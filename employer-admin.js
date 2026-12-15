function createEmployerAdmin(client) {
  const open = document.getElementById('employerAdminOpen');
  const refresh = document.getElementById('employerAdminRefresh');
  const status = document.getElementById('employerAdminStatus');
  const requests = document.getElementById('employerAdminRequests');
  const updateJobicyAccess = typeof createJobicyReview === 'function' ? createJobicyReview(client) : () => {};
  let account;
  let generation = 0;

  function append(parent, tag, content) {
    const element = document.createElement(tag);
    element.textContent = content;
    parent.append(element);
    return element;
  }

  async function decide(request, decision, actions) {
    const verb = decision === 'verified' ? 'Approve' : 'Decline';
    if (!window.confirm(`${verb} the verification request for ${request.company_name}?`)) return;
    const current = generation;
    actions.forEach(button => { button.disabled = true; });
    refresh.disabled = true;
    const { error } = await client.rpc('decide_employer_verification', {
      request_id: request.request_id, decision
    });
    if (current !== generation) return;
    if (error?.code === 'P0002') {
      await load('This request was already handled. ');
    } else if (error) {
      status.textContent = 'Could not save the decision. Refresh the requests before trying again.';
      refresh.disabled = false;
    } else {
      await load(decision === 'verified' ? 'Employer approved. ' : 'Employer declined. ');
    }
  }

  function display(request) {
    const card = append(requests, 'article', '');
    card.className = 'card';
    append(card, 'h2', request.company_name);
    append(card, 'p', 'Website: ' + request.website);
    append(card, 'p', 'Contact: ' + request.contact_email);
    append(card, 'p', 'Submitted: ' + new Date(request.submitted_at).toLocaleString());
    append(card, 'h3', 'Verification evidence');
    const evidence = append(card, 'p', request.evidence);
    evidence.style.whiteSpace = 'pre-wrap';
    evidence.style.overflowWrap = 'anywhere';
    const actions = ['Approve employer', 'Decline employer'].map(label => {
      const button = append(card, 'button', label);
      button.type = 'button';
      button.className = 'secondary';
      return button;
    });
    actions[0].addEventListener('click', () => decide(request, 'verified', actions));
    actions[1].addEventListener('click', () => decide(request, 'rejected', actions));
  }

  async function load(message = '') {
    const current = ++generation;
    requests.replaceChildren();
    refresh.disabled = true;
    status.textContent = 'Loading pending requests…';
    const { data, error } = await client.rpc('pending_employer_verifications');
    if (current !== generation) return;
    refresh.disabled = false;
    if (error) {
      status.textContent = error.code === '42501'
        ? 'This account does not have employer review access.'
        : 'Could not load requests. Use Refresh requests to try again.';
      return;
    }
    data.forEach(display);
    status.textContent = message + (data.length === 50 ? 'Showing the 50 oldest pending requests.' :
      data.length ? `${data.length} pending ${data.length === 1 ? 'request' : 'requests'}.` :
      'No pending requests.');
  }

  open.addEventListener('click', () => {
    go('employerAdmin');
    void load();
  });
  refresh.addEventListener('click', () => { if (account) void load(); });

  return async userId => {
    account = userId;
    updateJobicyAccess(false);
    const current = ++generation;
    requests.replaceChildren();
    open.classList.add('hidden');
    if (!account) {
      if (document.getElementById('employerAdmin').classList.contains('active')) go('employers');
      return;
    }
    const { data } = await client.rpc('can_review_employers');
    if (current === generation && data === true) {
      open.classList.remove('hidden');
      updateJobicyAccess(true);
    }
  };
}
