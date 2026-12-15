function createJobicyReview(client) {
  const el = id => document.getElementById(id);
  const open = el('jobicyOpen');
  const refresh = el('jobicyRefresh');
  const liveOpen = el('jobicyLiveOpen');
  const liveRefresh = el('jobicyLiveRefresh');
  const liveStatus = el('jobicyLiveStatus');
  const published = el('jobicyPublished');
  const reviewScreen = el('jobicyReview');
  const liveScreen = el('jobicyLive');
  const form = el('jobicyForm');
  const leads = el('jobicyLeads');
  const status = el('jobicyStatus');
  const formStatus = el('jobicyFormStatus');
  const states = [...el('jobState').options].map(option => option.value).filter(Boolean);
  let allowed = false;
  let generation = 0;
  let loadSequence = 0;
  let selected = null;
  let busy = false;

  function make(tag, text, parent) {
    const element = document.createElement(tag);
    element.textContent = text;
    parent.append(element);
    return element;
  }

  function button(text, parent) {
    const element = make('button', text, parent);
    element.className = 'secondary';
    element.type = 'button';
    return element;
  }

  for (const [target, source] of [['jobicyType','jobType'],['jobicyLevel','jobExperience'],['jobicyPeriod','jobPayPeriod']]) {
    for (const option of el(source).options) {
      el(target).add(new Option(option.value ? option.textContent : 'Select an option', option.value));
    }
  }

  function closeForm() {
    form.reset();
    formStatus.textContent = '';
    selected = null;
    form.classList.add('hidden');
  }

  async function decide(lead, action, details = {}) {
    if (!allowed || busy) return;
    const ticket = generation;
    busy = true;
    const controls = [reviewScreen, liveScreen].flatMap(screen => [...screen.querySelectorAll('button:not(.back)')]);
    controls.forEach(control => { control.disabled = true; });
    const message = action === 'publish' ? formStatus : action === 'withdraw' ? liveStatus : status;
    message.textContent = 'Saving…';
    try {
      const { error } = await client.rpc('review_jobicy_lead', { lead_id: lead.source_id, action, details });
      if (ticket !== generation) return;
      if (error) {
        const reasons = {
          '23505': 'This official posting is already listed or awaiting review.',
          '22023': 'Check the official link, pay, eligible states, and review checklist.',
          P0002: 'This lead is unavailable or already reviewed. Refresh the queue before trying again.'
        };
        message.textContent = reasons[error.code] || 'The decision could not be saved. Try again.';
        return;
      }
      closeForm();
      const saved = {publish:'Listing published.', dismiss:'Lead dismissed.', withdraw:'Listing withdrawn.'};
      await load(saved[action], action === 'withdraw' ? liveStatus : status);
    } catch {
      if (ticket === generation) message.textContent = 'The decision could not be saved. Try again.';
    } finally {
      controls.forEach(control => { control.disabled = false; });
      busy = false;
    }
  }

  function showLead(lead) {
    const isPublished = lead.decision === 'published';
    const card = make('article', '', isPublished ? published : leads);
    card.className = 'card';
    make('h2', lead.title, card);
    make('p', lead.company_name, card);
    const link = make('a', 'View source on Jobicy', card);
    link.href = lead.source_url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    const actions = make('div', '', card);
    actions.className = 'job-actions';
    if (isPublished) {
      make('p', lead.live ? 'Published' : 'Hidden while the source is unavailable', card);
      button('Withdraw listing', actions).addEventListener('click', () => {
        if (window.confirm('Remove this listing from the public job board?')) void decide(lead, 'withdraw');
      });
      return;
    }
    const data = lead.source_details;
    make('p', [data.geography, data.level, ...(Array.isArray(data.type) ? data.type : [])].filter(Boolean).join(' · '), card);
    if (data.salary_min && data.salary_max && data.currency) {
      make('p', 'Source pay: ' + [data.salary_min + '–' + data.salary_max, data.currency, data.period].filter(Boolean).join(' '), card);
    }
    button('Vet listing', actions).addEventListener('click', () => {
      closeForm();
      selected = lead;
      el('jobicySelected').textContent = lead.title + ' at ' + lead.company_name;
      form.classList.remove('hidden');
      el('jobicySelected').focus();
    });
    button('Dismiss lead', actions).addEventListener('click', () => {
      if (window.confirm('Dismiss this lead from the review queue?')) void decide(lead, 'dismiss');
    });
  }

  async function load(prefix = '', destination = status) {
    if (!allowed) return;
    const ticket = generation;
    const sequence = ++loadSequence;
    const isCurrent = () => ticket === generation && sequence === loadSequence;
    refresh.disabled = true;
    liveRefresh.disabled = true;
    status.textContent = 'Loading Jobs to Vet…';
    liveStatus.textContent = 'Loading Live Listings…';
    leads.replaceChildren();
    published.replaceChildren();
    try {
      const [{ data, error }, categories] = await Promise.all([
        client.rpc('list_jobicy_review'),
        client.from('job_categories').select('id,name').order('name')
      ]);
      if (!isCurrent()) return;
      if (error) throw Error('Listings unavailable');
      if (!categories.error) {
        const category = el('jobicyCategory');
        const previous = category.value;
        category.replaceChildren(new Option('Choose a category', ''), ...categories.data.map(c => new Option(c.name, c.id)));
        category.value = previous;
      }
      data.forEach(showLead);
      const pendingCount = leads.childElementCount;
      const publishedCount = published.childElementCount;
      const pendingMessage = pendingCount ? pendingCount + ' ready for review.' : 'No leads awaiting review.';
      const publishedMessage = publishedCount ? publishedCount + ' approved listings shown.' : 'No approved Jobicy listings to show.';
      status.textContent = [destination === status ? prefix : '', pendingMessage,
        categories.error ? 'Could not load job categories. Refresh before publishing.' : ''].filter(Boolean).join(' ');
      liveStatus.textContent = [destination === liveStatus ? prefix : '', publishedMessage].filter(Boolean).join(' ');
    } catch {
      if (!isCurrent()) return;
      status.textContent = 'Could not load Jobs to Vet. Refresh to try again.';
      liveStatus.textContent = 'Could not load Live Listings. Refresh to try again.';
    } finally {
      if (isCurrent()) {
        refresh.disabled = false;
        liveRefresh.disabled = false;
      }
    }
  }

  for (const [trigger, screen] of [[open, reviewScreen], [liveOpen, liveScreen]]) {
    trigger.addEventListener('click', () => {
      if (!allowed || busy) return;
      go(screen.id);
      void load();
    });
  }
  for (const trigger of [refresh, liveRefresh]) {
    trigger.addEventListener('click', () => { if (!busy) void load(); });
  }
  el('jobicyCancel').addEventListener('click', closeForm);
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (!selected || !allowed || busy) return;
    const details = Object.fromEntries(new FormData(form));
    const input = el('jobicyStates').value.trim().toUpperCase();
    details.eligible_states = input === 'ALL' ? states : input.split(',').map(state => state.trim());
    if (details.eligible_states.some(state => !states.includes(state)) || Number(details.salary_max) < Number(details.salary_min)) {
      formStatus.textContent = 'Use valid state abbreviations and confirm the minimum pay is no greater than the maximum.';
      return;
    }
    details.confirmed = true;
    void decide(selected, 'publish', details);
  });

  return permitted => {
    if (allowed === permitted) return;
    allowed = permitted;
    generation++;
    open.classList.toggle('hidden', !allowed);
    liveOpen.classList.toggle('hidden', !allowed);
    if (!allowed) {
      closeForm();
      leads.replaceChildren();
      published.replaceChildren();
      status.textContent = '';
      liveStatus.textContent = '';
      if ([reviewScreen, liveScreen].some(screen => screen.classList.contains('active'))) go('employers');
    }
  };
}
