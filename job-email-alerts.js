(() => {
  const panel = document.getElementById('jobEmailAlerts');
  const form = document.getElementById('jobEmailAlertForm');
  const status = document.getElementById('jobEmailAlertStatus');
  const email = document.getElementById('jobEmailAddress');
  const submit = form.querySelector('button');
  const manage = document.getElementById('jobEmailAlertManage');
  const request = location.hash.match(/^#job-alert-(confirm|stop)=([0-9a-f-]{36})$/i);

  async function callAlertEndpoint(name, params) {
    const response = await fetch(JOBTRUTH_SUPABASE_URL + '/rest/v1/rpc/' + name, {
      method: 'POST',
      headers: { apikey: JOBTRUTH_SUPABASE_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify(params)
    });
    if (!response.ok) throw new Error('Job alert request failed');
    return response.text();
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    submit.disabled = true;
    status.textContent = 'Requesting confirmation…';
    try {
      await callAlertEndpoint('request_job_alert_email', { address: email.value.trim() });
      form.reset();
      status.textContent = 'If this address needs confirmation, check your inbox for a JobTruth email.';
    } catch {
      status.textContent = 'We couldn’t process the request. Please try again later.';
    } finally {
      submit.disabled = false;
    }
  });

  if (location.hash === '#jobs' || request) go('jobs');
  if (!request) return;

  const subscribe = request[1].toLowerCase() === 'confirm';
  manage.hidden = false;
  manage.textContent = subscribe ? 'Confirm email alerts' : 'Unsubscribe from email alerts';
  status.textContent = subscribe ? 'Confirm below to start receiving alerts.' : 'Confirm below to stop receiving alerts.';
  panel.scrollIntoView({ block: 'start' });
  manage.focus({ preventScroll: true });
  manage.addEventListener('click', async () => {
    manage.disabled = true;
    try {
      const changed = await callAlertEndpoint('change_job_alert_email', {
        alert_token: request[2],
        subscribe
      });
      status.textContent = changed === 'true'
        ? (subscribe ? 'You’re subscribed to new job alerts.' : 'You’re unsubscribed from job alerts.')
        : 'This link is expired or has already been used. You can request a new confirmation below.';
      manage.hidden = true;
      history.replaceState(null, '', '#jobs');
    } catch {
      status.textContent = 'We couldn’t update your subscription. Please try again.';
      manage.disabled = false;
    }
  });
})();
