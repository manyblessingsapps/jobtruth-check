(() => {
  const el = id => document.getElementById(id);
  const authForm = el('employerAuth');
  const newPasswordForm = el('employerNewPassword');
  const profileForm = el('employerProfileForm');
  const evidenceForm = el('employerEvidenceForm');
  const authStatus = el('employerAuthStatus');
  const profileStatus = el('employerProfileStatus');
  const evidenceStatus = el('verificationStatus');
  const recoveryKey = 'jobtruth-employer-recovery';
  const redirectTo = 'https://jobtruth.sbuy2.com/';
  const callback = new URL(location.href);
  const hash = new URLSearchParams(callback.hash.slice(1));
  const emailReturn = hash.has('access_token') || hash.has('error') ||
    callback.searchParams.has('error') || callback.searchParams.has('code');

  if (emailReturn) {
    go('employers');
  } else {
    const analytics = document.createElement('script');
    analytics.async = true;
    analytics.src = 'https://gc.zgo.at/count.js';
    analytics.dataset.goatcounter = 'https://jobtruthcheck.goatcounter.com/count';
    document.body.append(analytics);
  }

  if (!window.supabase) {
    authStatus.textContent = 'Employer accounts could not load. Refresh to try again.';
    return;
  }

  // Existing email links return directly to this static site, including links opened on a different device.
  const client = window.supabase.createClient(JOBTRUTH_SUPABASE_URL, JOBTRUTH_SUPABASE_KEY, {
    auth: { flowType: 'implicit' }
  });
  const updateAdminSession = createEmployerAdmin(client);
  const updateJobSession = createJobSubmissions(client);
  let user = null;
  let profile = null;
  let loadedFor = null;
  let recovery = false;
  let generation = 0;

  function show(id, visible) {
    el(id).classList.toggle('hidden', !visible);
  }

  function render() {
    show('employerAuth', !user);
    show('employerNewPassword', recovery);
    show('employerSession', Boolean(user));
    show('employerProfileSummary', Boolean(user && !recovery && profile));
    show('employerProfileForm', Boolean(user && !recovery && loadedFor === user.id && !profile));
    show('employerEvidence', Boolean(user && !recovery && profile));
    el('employerSessionEmail').textContent = user?.email ?? '';
    updateJobSession(recovery ? null : user?.id, profile?.verification_status === 'verified');
  }

  async function loadProfile({ afterSave = false } = {}) {
    const request = ++generation;
    const owner = user.id;
    profileStatus.textContent = 'Loading your business profile…';
    const { data, error } = await client.from('employers')
      .select('id, company_name, website, verification_status').eq('owner_id', owner).maybeSingle();
    if (request !== generation) return;
    if (error) {
      profileStatus.textContent = 'Could not load your profile. Sign out and sign back in to retry.';
      return;
    }
    profile = data;
    loadedFor = owner;
    el('employerProfileCompany').textContent = profile?.company_name ?? '';
    el('employerProfileWebsite').textContent = profile?.website ?? '';
    profileStatus.textContent = '';
    render();
    if (!profile) return;

    show('employerEvidenceForm', false);
    evidenceStatus.textContent = 'Checking verification status…';
    if (profile.verification_status !== 'pending') {
      evidenceStatus.textContent = {
        verified: 'Your business is verified.',
        rejected: 'Your verification request was declined.',
        suspended: 'Your employer verification is suspended.'
      }[profile.verification_status] ?? 'Verification is unavailable for this account.';
      return;
    }
    const { data: requests, error: requestError } = await client.from('employer_verification')
      .select('id').eq('employer_id', profile.id).limit(1);
    if (request !== generation) return;
    if (requestError) {
      evidenceStatus.textContent = 'Could not check your verification request. Sign out and sign back in to retry.';
      return;
    }
    evidenceStatus.textContent = requests.length ? 'Your verification request is awaiting review.' : '';
    show('employerEvidenceForm', requests.length === 0);
    el('verificationEmail').value = user.email ?? '';
    if (afterSave && requests.length === 0 && el('employers').classList.contains('active')) {
      evidenceStatus.textContent = 'Business profile saved. Submit your verification request next.';
      el('employerEvidenceHeading').focus();
    }
  }

  client.auth.onAuthStateChange((event, session) => {
    const priorUser = user?.id;
    const priorRecovery = recovery;
    user = session?.user ?? null;
    if (event === 'PASSWORD_RECOVERY' && user) {
      sessionStorage.setItem(recoveryKey, user.id);
      go('employers');
    }
    if (!user) sessionStorage.removeItem(recoveryKey);
    recovery = Boolean(user && sessionStorage.getItem(recoveryKey) === user.id);
    if (priorUser !== user?.id || priorRecovery !== recovery) {
      generation++;
      const adminUser = recovery ? null : user?.id;
      setTimeout(() => updateAdminSession(adminUser), 0);
      profile = null;
      loadedFor = null;
      profileForm.reset();
      evidenceForm.reset();
      show('employerEvidenceForm', false);
      el('employerProfileCompany').textContent = '';
      el('employerProfileWebsite').textContent = '';
      profileStatus.textContent = '';
      evidenceStatus.textContent = '';
      if (user && !recovery) setTimeout(() => {
        if (user && !recovery && loadedFor !== user.id) void loadProfile();
      }, 0);
    }
    render();
    if (event === 'INITIAL_SESSION') {
      authForm.querySelectorAll('button').forEach(button => { button.disabled = false; });
      const failed = hash.has('error') || callback.searchParams.has('error') ||
        (emailReturn && !user);
      authStatus.textContent = failed ? 'This email link could not be used. Sign in or request a new link.' :
        emailReturn && user && !recovery ? 'Signed in. You can now complete your business profile.' : '';
      if (failed) history.replaceState(history.state, '', callback.pathname);
      if (recovery) go('employers');
    }
  });

  async function submit(form, status, action) {
    const buttons = [...form.querySelectorAll('button')];
    buttons.forEach(button => { button.disabled = true; });
    status.textContent = 'Please wait…';
    try {
      await action();
    } catch {
      status.textContent = 'Could not complete the request. Please try again.';
    } finally {
      buttons.forEach(button => { button.disabled = false; });
    }
  }

  authForm.addEventListener('submit', event => {
    event.preventDefault();
    const email = el('employerEmail').value.trim();
    const password = el('employerPassword').value;
    const register = event.submitter?.value === 'register';
    if (register && password.length < 12) {
      authStatus.textContent = 'Choose a password with at least 12 characters.';
      return;
    }
    void submit(authForm, authStatus, async () => {
      const { error } = register
        ? await client.auth.signUp({ email, password, options: { emailRedirectTo: redirectTo } })
        : await client.auth.signInWithPassword({ email, password });
      el('employerPassword').value = '';
      authStatus.textContent = error ? (
        error.code === 'email_not_confirmed' ? 'Confirm your business email before signing in.' :
        register ? 'Could not create the account. Check your email and password, or try signing in.' :
        'Could not sign in. Check your email and password.'
      ) : register && !user ? 'Check your inbox for a confirmation link, then sign in.' : 'Signed in.';
    });
  });

  el('jobtruthAdminSignIn')?.addEventListener('click', event => {
    event.preventDefault();
    const email = el('employerEmail');
    email.focus({ preventScroll: true });
    email.scrollIntoView({ block: 'center' });
  });

  el('employerReset').addEventListener('click', () => {
    const email = el('employerEmail');
    if (!email.reportValidity()) return;
    void submit(authForm, authStatus, async () => {
      const { error } = await client.auth.resetPasswordForEmail(email.value.trim(), { redirectTo });
      authStatus.textContent = error && error.status !== 404
        ? 'Could not request a reset link right now. Try again later.'
        : 'If the email has an account, a password reset link will arrive shortly.';
    });
  });

  newPasswordForm.addEventListener('submit', event => {
    event.preventDefault();
    if (!recovery) return;
    void submit(newPasswordForm, authStatus, async () => {
      const { error } = await client.auth.updateUser({ password: el('newEmployerPassword').value });
      if (error) {
        authStatus.textContent = 'Could not update your password. Try a different password or request a new reset link.';
        return;
      }
      newPasswordForm.reset();
      const { error: signOutError } = await client.auth.signOut({ scope: 'local' });
      authStatus.textContent = signOutError
        ? 'Password updated. Use Sign out before signing in with your new password.'
        : 'Password updated. Sign in with your new password.';
    });
  });

  el('employerSignOut').addEventListener('click', () => {
    void submit(el('employerSession'), authStatus, async () => {
      const { error } = await client.auth.signOut({ scope: 'local' });
      if (!error) authForm.reset();
      authStatus.textContent = error ? 'Could not sign out. Please try again.' : 'Signed out.';
    });
  });

  profileForm.addEventListener('submit', event => {
    event.preventDefault();
    if (!user || recovery || loadedFor !== user.id || profile) return;
    const name = el('employerCompany').value.trim();
    const website = new URL(el('employerWebsite').value);
    if (!name || website.protocol !== 'https:' || website.username || website.password) {
      profileStatus.textContent = 'Enter your legal business name and a public HTTPS website address.';
      return;
    }
    const owner = user.id;
    void submit(profileForm, profileStatus, async () => {
      const { error } = await client.from('employers').insert({
        owner_id: owner, company_name: name, website: website.href
      });
      if (user?.id !== owner || recovery) return;
      if (error && error.code !== '23505') {
        profileStatus.textContent = 'Could not save your profile. Check your business details and try again.';
        return;
      }
      await loadProfile({ afterSave: true });
    });
  });

  evidenceForm.addEventListener('submit', event => {
    event.preventDefault();
    if (!user || recovery || profile?.verification_status !== 'pending') return;
    const evidence = el('verificationEvidence').value.trim();
    if (!evidence) {
      evidenceStatus.textContent = 'Describe your role and include public evidence of hiring authority.';
      return;
    }
    const owner = user.id;
    void submit(evidenceForm, evidenceStatus, async () => {
      const { error } = await client.from('employer_verification').insert({
        employer_id: profile.id, contact_email: el('verificationEmail').value.trim(), evidence
      });
      if (user?.id !== owner || recovery) return;
      if (error && error.code !== '23505') {
        evidenceStatus.textContent = 'Could not submit your request. Check your information and try again.';
        return;
      }
      evidenceForm.reset();
      await loadProfile();
    });
  });
})();
