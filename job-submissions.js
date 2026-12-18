function createJobSubmissions(client) {
  const el = id => document.getElementById(id);
  const testCheckoutEnabled = location.hostname !== 'jobtruth.sbuy2.com' &&
    document.querySelector('meta[name="jobtruth-stripe-test"]')?.content === 'enabled';
  const liveCheckoutEnabled = location.origin === 'https://jobtruth.sbuy2.com' &&
    document.querySelector('meta[name="jobtruth-stripe-live"]')?.content === 'enabled';
  const checkoutEnabled = testCheckoutEnabled || liveCheckoutEnabled;
  const checkoutReturn = new URLSearchParams(location.search).get('job_checkout');
  const employerOpen = el('submitJobOpen');
  const reviewOpen = el('reviewJobsOpen');
  const form = el('submitJobForm');
  const submitButton = el('submitJobButton');
  const cancel = el('submitJobCancel');
  const category = el('submitJobCategory');
  const submitStatus = el('submitJobStatus');
  const nationwide = el('submitJobNationwide');
  const employment = el('submitJobEmployment');
  const experience = el('submitJobExperience');
  const period = el('submitJobPeriod');
  let account = null;
  let verified = false;
  let generation = 0;
  let editing = null;
  let newId;
  let categoriesLoaded = false;
  let employerLoad = 0;
  let reviewLoad = 0;

  function make(parent, tag, value) {
    const element = document.createElement(tag);
    element.textContent = value;
    parent.append(element);
    return element;
  }

  for (const [from, to] of [['jobType', employment], ['jobExperience', experience], ['jobPayPeriod', period]]) {
    for (const source of el(from).options) {
      const option = source.cloneNode(true);
      if (!option.value) option.textContent = 'Choose an option';
      to.append(option);
    }
  }
  const states = [...el('jobState').options].filter(option => option.value).map(option => {
    const label = make(el('submitJobStates'), 'label', '');
    const box = make(label, 'input', '');
    box.type = 'checkbox';
    box.name = 'eligible_states';
    box.value = option.value;
    label.append(' ' + option.value);
    return box;
  });
  nationwide.addEventListener('change', () => {
    states.forEach(box => { box.checked = nationwide.checked; });
  });
  el('submitJobStates').addEventListener('change', () => {
    nationwide.checked = states.every(box => box.checked);
  });

  function resetForm() {
    form.reset();
    editing = null;
    newId = undefined;
    submitButton.textContent = 'Submit for review';
    cancel.classList.add('hidden');
  }

  function edit(job) {
    resetForm();
    editing = job;
    for (const name of ['title','description','application_url','category_id','employment_type',
      'experience_level','salary_min','salary_max','salary_period']) {
      form.elements.namedItem(name).value = job[name];
    }
    states.forEach(box => { box.checked = job.eligible_states.includes(box.value); });
    nationwide.checked = states.every(box => box.checked);
    form.elements.namedItem('fully_remote').checked = true;
    form.elements.namedItem('no_fees').checked = true;
    submitButton.textContent = 'Resubmit for review';
    cancel.classList.remove('hidden');
    submitStatus.textContent = job.review_notes || '';
    el('submitJobTitle').focus();
  }
  cancel.addEventListener('click', () => {
    resetForm();
    submitStatus.textContent = '';
  });

  function statusLabel(job) {
    if (job.status === 'approved' && job.payment_status === 'unpaid') return 'Awaiting payment';
    return {
      pending: 'Pending review', changes_requested: 'Changes requested', approved: 'Approved',
      rejected: 'Declined', published: 'Published', closed: 'Closed'
    }[job.status] || job.status;
  }

  function employerCard(list, job, canPay) {
    const card = make(list, 'article', '');
    card.className = 'card';
    make(card, 'h3', job.title);
    make(card, 'p', statusLabel(job));
    if (job.status === 'approved' && job.payment_status === 'unpaid') {
      make(card, 'p', testCheckoutEnabled ? '$29 test checkout for 30 days.' : '$19 introductory rate for 30 days after publication (regularly $29).');
    }
    if (job.status === 'published' && job.payment_status === 'free') {
      make(card, 'p', 'First listing published free for 30 days.');
    }
    if (job.revision) {
      const revisionStatus = {
        pending: 'Edits pending review',
        changes_requested: 'Changes requested on your edits',
        rejected: 'Edits declined'
      }[job.revision.status];
      make(card, 'p', revisionStatus);
      if (job.revision.notes) make(card, 'p', job.revision.notes).className = 'job-review-text';
    } else if (job.review_notes) {
      make(card, 'p', job.review_notes).className = 'job-review-text';
    }
    if (canPay && verified && job.status === 'approved' && job.payment_status === 'unpaid') {
      const button = make(card, 'button', testCheckoutEnabled ? 'Open Stripe test checkout' : 'Pay $19 with Stripe');
      button.type = 'button';
      button.className = 'secondary';
      const message = make(card, 'p', '');
      message.setAttribute('role', 'status');
      button.addEventListener('click', async () => {
        button.disabled = true;
        const { data, error } = await client.functions.invoke('job-checkout', { body: { job_id: job.id } });
        if (!error && typeof data?.url === 'string' && data.url.startsWith('https://checkout.stripe.com/')) {
          location.assign(data.url);
          return;
        }
        message.textContent = 'Could not open Stripe checkout. Refresh your listings or try again.';
        button.disabled = false;
      });
    }
    if (['approved', 'published'].includes(job.status) && job.revision?.status !== 'pending') {
      const button = make(card, 'button', job.revision ? 'Revise and resubmit edits' : 'Edit listing');
      button.type = 'button';
      button.className = 'secondary';
      button.addEventListener('click', () => {
        edit({
          ...job,
          ...Object.fromEntries(Object.entries(job.revision?.details ?? {}).filter(([, value]) => value !== null)),
          id: job.id,
          submitted_at: job.revision?.submitted_at ?? job.submitted_at,
          review_notes: job.revision?.notes
        });
        submitButton.textContent = 'Submit edits for review';
      });
    }
    if (job.status === 'changes_requested') {
      const button = make(card, 'button', 'Edit and resubmit');
      button.type = 'button';
      button.className = 'secondary';
      button.addEventListener('click', () => edit(job));
    }
  }

  const optionName = (select, value) =>
    [...select.options].find(option => option.value === value)?.textContent || value;
  const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

  function reviewCard(list, job) {
    const card = make(list, 'article', '');
    card.className = 'card';
    make(card, 'h2', job.title);
    if (job.is_revision) make(card, 'p', 'Proposed edits to an approved listing');
    make(card, 'p', `${job.company_name} · ${job.category_name}`);
    make(card, 'p', `${optionName(employment, job.employment_type)} · ${optionName(experience, job.experience_level)}`);
    make(card, 'p', `${dollars.format(job.salary_min)}–${dollars.format(job.salary_max)} per ${job.salary_period}`);
    make(card, 'p', `Eligible states: ${job.eligible_states.join(', ')}`);
    make(card, 'p', `Employer website: ${job.employer_website}`).className = 'job-review-text';
    make(card, 'p', `Application link: ${job.application_url}`).className = 'job-review-text';
    make(card, 'p', 'Employer confirmed this job is fully remote in the U.S. and has no applicant fees.');
    make(card, 'p', job.description).className = 'job-review-text';
    if (job.review_notes) make(card, 'p', `Previous feedback: ${job.review_notes}`).className = 'job-review-text';
    const label = make(card, 'label', 'Feedback for the employer (required when requesting changes)');
    const notes = make(label, 'textarea', '');
    notes.maxLength = 3000;
    const message = make(card, 'p', '');
    message.setAttribute('role', 'status');
    const actions = [
      ['approved', job.is_revision ? 'Approve edits' : 'Approve listing'],
      ['changes_requested', 'Request changes'],
      ['rejected', job.is_revision ? 'Decline edits' : 'Decline listing']
    ].map(([decision, labelText]) => {
      const button = make(card, 'button', labelText);
      button.type = 'button';
      button.className = 'secondary';
      button.addEventListener('click', async () => {
        if (decision === 'changes_requested' && !notes.value.trim()) {
          message.textContent = 'Enter the changes the employer needs to make.';
          notes.focus();
          return;
        }
        if (!window.confirm(`${labelText} for “${job.title}”?`)) return;
        const current = generation;
        actions.forEach(action => { action.disabled = true; });
        const { data, error } = await client.rpc(job.is_revision ? 'review_job_revision' : 'review_job_submission', {
          job_id: job.id, submitted_version: job.submitted_at, decision, notes: notes.value.trim()
        });
        if (generation !== current) return;
        if (error && error.code !== 'P0002') {
          message.textContent = error.code === '22023'
            ? 'Approval requires a valid public website on the verified business profile.'
            : 'Could not save the decision. Try again or refresh the list.';
          actions.forEach(action => { action.disabled = false; });
          return;
        }
        const approval = job.is_revision ? 'Edits approved and applied to the listing.' :
          data === 'published' ? 'First listing approved and published free for 30 days.' :
            (testCheckoutEnabled ? 'Listing approved and awaiting the $29 test payment.' : 'Listing approved and awaiting the $19 introductory payment.');
        const result = error ? 'This submission changed or was already reviewed.' : {
          approved: approval,
          changes_requested: 'Changes requested.',
          rejected: job.is_revision ? 'Edits declined. The approved version was kept.' : 'Listing declined.'
        }[decision];
        await loadListings(true, result);
      });
      return button;
    });
  }

  async function liveCheckoutReady() {
    try {
      const response = await fetch(JOBTRUTH_SUPABASE_URL + '/functions/v1/job-checkout/readiness', {
        cache: 'no-store'
      });
      if (!response.ok) return false;
      const readiness = await response.json();
      return readiness.ready === true && readiness.checkout_enabled === true;
    } catch {
      return false;
    }
  }

  async function loadListings(review, message = '') {
    const current = generation;
    const request = review ? ++reviewLoad : ++employerLoad;
    const status = el(review ? 'reviewJobsStatus' : 'employerJobsStatus');
    const list = el(review ? 'reviewJobListings' : 'employerJobListings');
    list.replaceChildren();
    status.textContent = 'Loading listings…';
    const { data, error } = await client.rpc('list_job_submissions', { review_queue: review });
    if (current !== generation || request !== (review ? reviewLoad : employerLoad)) return;
    if (error) {
      status.textContent = 'Could not load listings. Reopen this screen or refresh the list.';
      return;
    }
    const returning = !review && checkoutEnabled && checkoutReturn === 'returned'
      ? 'Stripe checkout closed. Refresh your listings to check publication after payment confirmation.' : '';
    status.textContent = [message, returning, data.length ? '' : review ? 'No pending listings.' : 'You have no listings yet.']
      .filter(Boolean).join(' ');
    const canPay = !review && (testCheckoutEnabled || (liveCheckoutEnabled &&
      data.some(job => job.status === 'approved' && job.payment_status === 'unpaid') &&
      await liveCheckoutReady()));
    if (current !== generation || request !== (review ? reviewLoad : employerLoad)) return;
    data.forEach(job => {
      if (review) reviewCard(list, job);
      else employerCard(list, job, canPay);
    });
  }

  employerOpen.addEventListener('click', async () => {
    go('employerJobs');
    void loadListings(false);
    if (categoriesLoaded) return;
    submitButton.disabled = true;
    const { data, error } = await client.from('job_categories').select('id, name').order('name');
    if (error) {
      submitStatus.textContent = 'Could not load categories. Reopen Submit a Job to retry.';
      return;
    }
    category.replaceChildren(new Option('Choose a category', ''), ...data.map(item => new Option(item.name, item.id)));
    categoriesLoaded = true;
    submitButton.disabled = false;
  });
  reviewOpen.addEventListener('click', () => {
    go('jobAdmin');
    void loadListings(true);
  });
  el('reviewJobsRefresh').addEventListener('click', () => { void loadListings(true); });

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!verified || !categoriesLoaded || submitButton.disabled) return;
    const fields = new FormData(form);
    const selected = fields.getAll('eligible_states');
    const link = new URL(fields.get('application_url'));
    if (link.protocol !== 'https:' || link.username || link.password || !selected.length ||
        Number(fields.get('salary_max')) < Number(fields.get('salary_min'))) {
      submitStatus.textContent = 'Enter a public HTTPS application link, select eligible states, and check the pay range.';
      return;
    }
    const current = generation;
    const details = Object.fromEntries(fields);
    delete details.no_fees;
    const args = {
      job_id: editing ? editing.id : (newId ??= crypto.randomUUID()),
      details: { ...details, application_url: link.href, eligible_states: selected,
        fully_remote: fields.has('fully_remote'), applicant_fees: !fields.has('no_fees') }
    };
    if (editing) args.previous_submission = editing.submitted_at;
    submitButton.disabled = true;
    cancel.disabled = true;
    submitStatus.textContent = 'Submitting…';
    const { error } = await client.rpc('save_job_submission', args);
    if (current !== generation) return;
    submitButton.disabled = false;
    cancel.disabled = false;
    if (error) {
      submitStatus.textContent = error.code === 'P0002' ? 'This listing changed. Reopen Submit a Job to refresh.' :
        'Could not submit the listing. Check the job details and try again.';
      return;
    }
    const revised = editing && ['approved', 'published'].includes(editing.status);
    resetForm();
    submitStatus.textContent = revised ? 'Edits submitted for review. The approved version stays in place.' :
      'Listing submitted for review.';
    await loadListings(false);
  });

  return (userId, isVerified) => {
    const newlyVerified = !verified && Boolean(userId && isVerified);
    verified = Boolean(userId && isVerified);
    employerOpen.classList.toggle('hidden', !verified);
    if (newlyVerified && checkoutEnabled && checkoutReturn) {
      const returningUser = userId;
      setTimeout(() => { if (account === returningUser && verified) employerOpen.click(); }, 0);
    }
    if (account === userId) return;
    account = userId;
    const current = ++generation;
    reviewOpen.classList.add('hidden');
    el('employerJobListings').replaceChildren();
    el('reviewJobListings').replaceChildren();
    submitStatus.textContent = '';
    resetForm();
    cancel.disabled = false;
    submitButton.disabled = !categoriesLoaded;
    if (el('jobAdmin').classList.contains('active') || el('employerJobs').classList.contains('active')) go('employers');
    if (account) setTimeout(async () => {
      if (current !== generation) return;
      const { data } = await client.rpc('can_review_employers');
      if (current === generation) reviewOpen.classList.toggle('hidden', data !== true);
    }, 0);
  };
}
