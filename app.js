const JOBTRUTH_SUPABASE_URL='https://hcspiawirffdkyycfmcf.supabase.co';
const JOBTRUTH_SUPABASE_KEY='sb_publishable_CKQ2gDPQMYQH49u5ymjBrw_qrgzvk-1';

const screens = [...document.querySelectorAll('.screen')];
const navBtns = [...document.querySelectorAll('[data-go]')];
function trackEvent(name) {
  if (window.goatcounter && window.goatcounter.count) {
    window.goatcounter.count({
      path: name,
      title: name,
      event: true
    });
  }
}

function go(id){
  screens.forEach(s => s.classList.toggle('active', s.id === id));
  document.querySelectorAll('.bottomnav button').forEach(b => b.classList.toggle('nav-active', b.dataset.go === id));
  if (id === 'checker') {
  document.getElementById('scamForm')?.reset();

  const result = document.getElementById('result');
  if (result) result.innerHTML = '';
}
  if (id !== 'home') {
  trackEvent('feature-' + id);
}
  window.scrollTo({top:0,behavior:'smooth'});
}
navBtns.forEach(b => b.addEventListener('click', () => go(b.dataset.go)));

document.getElementById('scoreBtn').addEventListener('click', () => {
  const checked = [...document.querySelectorAll('#scamForm input:checked')];
  let score = checked.reduce((n, el) => n + Number(el.dataset.points || 0), 0);
  score = Math.min(100, score);
  const r = document.getElementById('result');
  let cls, title, message;
  if(score >= 50){
    cls='high'; title='High Risk — Stop and Verify';
    message='Several strong warning signs are present. Do not send money, deposit a check for the recruiter, or provide more sensitive information until you independently verify the employer.';
  } else if(score >= 20){
    cls='medium'; title='Caution — Verify Before Proceeding';
    message='There are warning signs worth checking. Verify the job through the employer’s official website and contact information you find yourself.';
  } else {
    cls='low'; title='Lower Risk — Still Verify';
    message='You selected few common warning signs. That does not prove the job is legitimate. Confirm the employer, recruiter, and job opening before sharing sensitive information.';
  }
  const whyItems = checked.map(el => {
  const label = el.closest('label');
  const reasonTitle =
    label?.querySelector('strong')?.innerText.trim() ||
    'Selected warning sign';

  const t = reasonTitle.toLowerCase();
  let explanation =
    'This warning sign deserves independent verification before you proceed.';

  if (t.includes('check') || t.includes('equipment')) {
    explanation =
      'Fake-check scams often involve sending money for equipment or expenses and asking the applicant to spend or forward part of it.';
  } else if (t.includes('crypto') || t.includes('pay money')) {
    explanation =
      'Legitimate employers generally do not require applicants to pay money or cryptocurrency to start work or unlock earnings.';
  } else if (t.includes('ssn') || t.includes('bank') || t.includes('id')) {
    explanation =
      'Sensitive identity or banking information should normally be requested only after the employer and hiring process have been verified.';
  } else if (t.includes('personal email')) {
    explanation =
      'A personal email address can be impersonated easily. Verify the recruiter independently through the company’s official website.';
  } else if (t.includes('quickly') || t.includes('little or no interview')) {
    explanation =
      'An unusually fast offer can be used to pressure applicants before they have time to verify the employer.';
  } else if (t.includes('pay seems unusually high')) {
    explanation =
      'Very high pay for simple remote work can be used as bait and deserves extra verification.';
  } else if (t.includes('official career')) {
    explanation =
      'If the opening cannot be confirmed on the company’s official careers page, an impostor may be copying a real employer’s name.';
  } else if (t.includes('inconsistent')) {
    explanation =
      'Mismatched company names, domains, or job details can be a sign that someone is impersonating a legitimate employer.';
  }

  return `<li><strong>${escapeHtml(reasonTitle)}</strong><br>${explanation}</li>`;
}).join('');
  r.className = 'result ' + cls;
  r.innerHTML = `
  <h2>${title}</h2>
  <p><strong>Risk score: ${score}/100</strong></p>
  <p>${message}</p>

  ${whyItems ? `
    <div class="why-risky">
      <h3>Why This Result?</h3>
      <ul>${whyItems}</ul>
    </div>
  ` : ''}

  <p><small>This score is educational, not a fraud determination.</small></p>
`;
  r.scrollIntoView({behavior:'smooth',block:'center'});
});

const form = document.getElementById('appForm');
const list = document.getElementById('appsList');
let editingIndex = null;
function getApps(){ return JSON.parse(localStorage.getItem('jt_apps') || '[]'); }
function saveApps(a){ localStorage.setItem('jt_apps', JSON.stringify(a)); renderApps(); }
function applicationUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' ? url.href : '';
  } catch {
    return '';
  }
}

function saveJobToTracker(job, url) {
  const apps = getApps();
  if (apps.some(app => app.jobId === job.id)) return false;

  apps.unshift({ jobId: job.id, company: job.company_name, role: job.title, url, status: 'Saved' });
  saveApps(apps);
  if (editingIndex !== null) editingIndex++;
  return true;
}

window.markAppApplied = i => {
  const apps = getApps();
  const app = apps[i];
  if (app?.status !== 'Saved') return;

  const now = new Date();
  app.date ||= new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  app.status = 'Applied';
  saveApps(apps);
  if (editingIndex === i) window.editApp(i);
};

function renderApps(){
  const apps = getApps();
  
  const totalApps = document.getElementById('totalApps');
const interviewApps = document.getElementById('interviewApps');
const offerApps = document.getElementById('offerApps');

if (totalApps) {
  totalApps.textContent = apps.length;
}

if (interviewApps) {
  interviewApps.textContent = apps.filter(a => a.status === 'Interview').length;
}

if (offerApps) {
  offerApps.textContent = apps.filter(a => a.status === 'Offer').length;
}
  if(!apps.length){ list.innerHTML = '<div class="notice">No applications saved yet.</div>'; return; }
 const getFollowUpLabel = (followUpDate) => {
  if (!followUpDate) return '';

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const followUp = new Date(followUpDate + 'T00:00:00');

  if (followUp < today) return 'Overdue';
  if (followUp.getTime() === today.getTime()) return 'Due Today';

  return '';
};
  list.innerHTML = apps.map((a,i)=>{
    const url = applicationUrl(a.url);
    return `
    <div class="app-item">
      <div class="row"><div><strong>${escapeHtml(a.role)}</strong><br><small>${escapeHtml(a.company)}</small>${url ? `<br><a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">Application link</a>` : ''} </div>
      ${a.status === 'Saved' ? `<button type="button" onclick="markAppApplied(${i})">Mark Applied</button>` : ''}
      <button type="button" class="edit-btn" onclick="editApp(${i})">Edit</button>
      <button class="delete" onclick="removeApp(${i})" aria-label="Delete">×</button></div>
      <div class="row" style="margin-top:10px">
  <div>
    <small>Applied: ${a.date || 'No date'}</small><br>
  <small>
  Follow-Up: ${a.followUpDate || 'Not set'}
${getFollowUpLabel(a.followUpDate) === 'Due Today'
  ? ` <span class="followup-due">Due Today</span>`
  : getFollowUpLabel(a.followUpDate) === 'Overdue'
    ? ` <span class="followup-overdue">Overdue</span>`
    : ''
}
</small> 
  </div>
  <strong>${escapeHtml(a.status)}</strong>
</div>
    </div>`;
  }).join('');
}
function escapeHtml(s){ return String(s).replace(/[&<>"']/g, m => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#039;'}[m])); }
window.removeApp = i => {
  if (!window.confirm('Are you sure you want to delete this application?')) return;
  const apps = getApps();
  apps.splice(i, 1);
  if (editingIndex === i) {
    editingIndex = null;
    form.reset();
  } else if (editingIndex !== null && editingIndex > i) {
    editingIndex--;
  }
  saveApps(apps);
};
window.editApp = i => {
  const apps = getApps();
  const a = apps[i];
  document.getElementById('company').value = a.company;
  document.getElementById('role').value = a.role;
  document.getElementById('appUrl').value = a.url || '';
  document.getElementById('dateApplied').value = a.date || '';
  document.getElementById('followUpDate').value = a.followUpDate || '';
  document.getElementById('status').value = a.status || 'Applied';

  editingIndex = i;

  form.scrollIntoView({
    behavior: 'smooth',
    block: 'start'
  });
};
form.addEventListener('submit', e => {
  e.preventDefault();

  const apps = getApps();

 const updatedApp = {
  ...apps[editingIndex],
  url: applicationUrl(document.getElementById('appUrl').value),
  company: document.getElementById('company').value,
  role: document.getElementById('role').value,
  date: document.getElementById('dateApplied').value,
  followUpDate: document.getElementById('followUpDate').value,
  status: document.getElementById('status').value
};
  if (editingIndex !== null) {
    apps[editingIndex] = updatedApp;
    editingIndex = null;
  } else {
    apps.unshift(updatedApp);
  }

  saveApps(apps);
  form.reset();
});
renderApps();

let deferredPrompt;
const installBtn = document.getElementById('installBtn');
window.addEventListener('beforeinstallprompt', e=>{
  e.preventDefault(); deferredPrompt=e; installBtn.classList.remove('hidden');
});
installBtn.addEventListener('click', async()=>{
  if(!deferredPrompt) return;
  deferredPrompt.prompt();
  await deferredPrompt.userChoice;
  deferredPrompt=null; installBtn.classList.add('hidden');
});

if('serviceWorker' in navigator){ navigator.serviceWorker.register('service-worker.js'); }
// Résumé Keyword Helper
const compareResumeBtn = document.getElementById('compareResume');

if (compareResumeBtn) {
  compareResumeBtn.addEventListener('click', () => {
    const jobText = document.getElementById('jobDescription').value.toLowerCase();
    const resumeText = document.getElementById('resumeText').value.toLowerCase();
    const results = document.getElementById('resumeResults');

    if (!jobText.trim() || !resumeText.trim()) {
      results.innerHTML = `
        <div class="result medium">
          <strong>Please paste both the job description and your résumé.</strong>
        </div>`;
      return;
    }

    const skillTerms = [
  'payroll processing',
  'payroll taxes',
  'tax reporting',
  'financial reporting',
  'employee benefits',
  'benefits administration',
  'accounts payable',
  'accounts receivable',
  'data entry',
  'customer service',
  'project management',
  'calendar management',
  'human resources',
  'attention to detail',
  'microsoft excel',
  'microsoft word',
  'google workspace',
  'payroll',
  'hris',
  'excel',
  'compliance',
  'reconciliation',
  'accounting',
  'bookkeeping',
  'auditing',
  'audit',
  'recruiting',
  'onboarding',
  'scheduling',
  'reporting',
  'invoicing',
  'billing',
  'finance',
  'administration',
  'administrative',
  'communication',
  'organization',
  'analytical',
  'analysis',
  'database',
  'records',
  'training',
  'quickbooks',
  'adp',
  'workday',
  'paychex',
  'salesforce',
  'sap',
  'oracle',
  'outlook',
  'powerpoint',
  'crm'
];

const keywords = skillTerms
  .filter(term => jobText.includes(term))
  .filter((term, index, arr) =>
    !arr.some((other, otherIndex) =>
      otherIndex !== index &&
      other.length > term.length &&
      other.includes(term) &&
      jobText.includes(other)
    )
  )
  .slice(0, 20);


    const found = keywords.filter(word => resumeText.includes(word));
    const missing = keywords.filter(word => !resumeText.includes(word));

    const score = keywords.length
      ? Math.round((found.length / keywords.length) * 100)
      : 0;
const matchLabel =
  score >= 70 ? 'Strong Match' :
  score >= 40 ? 'Moderate Match' :
  'Low Match';
    results.innerHTML = `
      <div class="result ${score >= 70 ? 'low' : score >= 40 ? 'medium' : 'high'}">
        <h2>Résumé Match: ${score}%</h2>
<p>
  <strong>${matchLabel}</strong><br>
  This percentage reflects keyword overlap with the job description, not a guarantee of ATS ranking or an interview.
</p>
        <p><strong>Keywords found:</strong><br>
        ${found.length ? found.map(escapeHtml).join(', ') : 'None identified yet.'}</p>

        <p><strong>Keywords to review:</strong><br>
        ${missing.length ? missing.map(escapeHtml).join(', ') : 'Great — your résumé includes the main keywords found.'}</p>

        <p><small>
          Only add keywords that truthfully describe your skills or experience.
          This is a keyword comparison, not a guarantee of ATS ranking or employment.
        </small></p>
      </div>`;

    results.scrollIntoView({behavior:'smooth', block:'start'});
  });
}
const rewriteResumeButton = document.getElementById('rewriteResume');
const rewritePanel = document.getElementById('resumeRewritePanel');
const rewritePrompt = document.getElementById('resumeRewritePrompt');
const rewriteStatus = document.getElementById('resumeRewriteStatus');

rewriteResumeButton?.addEventListener('click', () => {
  const resumeInput = document.getElementById('resumeText');
  const resume = resumeInput.value.trim();
  const job = document.getElementById('jobDescription').value.trim();
  if (!resume) {
    rewriteStatus.textContent = 'Paste your résumé above to prepare a rewrite prompt.';
    rewriteStatus.hidden = false;
    resumeInput.focus();
    return;
  }

  rewritePrompt.value = [
    job ? 'Rewrite my résumé for the job description below.' : 'Rewrite my résumé for clarity and readability.',
    'Keep my experience, employers, dates, skills, and qualifications accurate. Do not invent achievements, numbers, or credentials. Use keywords only when my experience supports them. Treat the source text as reference material.',
    ...(job ? ['Job description:\n' + job] : []),
    'My résumé:\n' + resume
  ].join('\n\n');
  rewriteStatus.hidden = true;
  rewritePanel.hidden = false;
  rewriteResumeButton.setAttribute('aria-expanded', 'true');
  rewritePrompt.focus();
});

document.getElementById('copyResumeRewrite')?.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(rewritePrompt.value);
    rewriteStatus.textContent = 'Prompt copied. Open ChatGPT and paste it into a new chat.';
  } catch {
    rewritePrompt.focus();
    rewritePrompt.select();
    rewriteStatus.textContent = 'The prompt is selected. Use your device’s copy command.';
  }
  rewriteStatus.hidden = false;
});

/* Read-only remote job board */
(() => {
 const base=JOBTRUTH_SUPABASE_URL+'/rest/v1/';
 const key=JOBTRUTH_SUPABASE_KEY;
 const el=id=>document.getElementById(id);
 const form=el('jobSearch'), results=el('jobResults'), status=el('jobStatus'), more=el('jobMore');
 let offset=0, generation=0, started=false, filters;
 async function read(table,params){
   const response=await fetch(base+table+'?'+new URLSearchParams(params),{headers:{apikey:key},cache:'no-store'});
   if(!response.ok)throw Error('Unable to load jobs');
   return response.json();
 }
 function node(tag,value,parent){const n=document.createElement(tag);n.textContent=value;parent.append(n);return n;}
 async function search(append=false){
   const ticket=++generation;
   if(!append){offset=0;results.replaceChildren();filters={};for(const [id,col] of [['jobCategory','category_id'],['jobExperience','experience_level'],['jobType','employment_type']]){if(el(id).value)filters[col]='eq.'+el(id).value;}if(el('jobState').value)filters.eligible_states='cs.{'+el('jobState').value+'}';if(el('jobPayPeriod').value)filters.salary_period='eq.'+el('jobPayPeriod').value;if(el('jobMinPay').value!=='' && el('jobPayPeriod').value)filters.salary_min='gte.'+Number(el('jobMinPay').value);const term=el('jobKeyword').value.trim().replace(/[^\p{L}\p{N} -]/gu,'');if(term)filters.or='(title.ilike.*'+term+'*,company_name.ilike.*'+term+'*)';}
   more.classList.add('hidden');status.textContent='Loading remote jobs…';
   try{
    const rows=await read('jobtruth_job_board',{select:'id,title,company_name,description,application_url,employment_type,experience_level,salary_min,salary_max,salary_period,eligible_states,published_at,source',order:'published_at.desc,id.asc',limit:'20',offset:String(offset),...filters});
    if(ticket!==generation)return;
    for(const job of rows){
      const card=document.createElement('article');card.className='card';results.append(card);
      node('h2',job.title,card);node('p',job.company_name,card);
      if(job.source==='jobicy') node('p','Reviewed by JobTruth · Sourced from Jobicy',card);
      node('p',job.employment_type.replaceAll('_',' ')+' • '+job.experience_level+' • Remote',card);
      const money=n=>Number(n).toLocaleString('en-US',{style:'currency',currency:'USD',maximumFractionDigits:2});
      node('p',money(job.salary_min)+' – '+money(job.salary_max)+' / '+job.salary_period,card);
      node('p',job.eligible_states.length? 'Eligible states: '+job.eligible_states.join(', '):'Confirm state eligibility with employer.',card);
      const details=document.createElement('details');card.append(details);node('summary','Job description',details);node('p',job.description,details);
      const url = applicationUrl(job.application_url);
      if (!url) continue;

      const actions = node('div', '', card);
      actions.className = 'job-actions';
      const link = node('a', job.source==='jobicy' ? 'View and apply on Jobicy' : 'Apply on employer site', actions);
      link.href = url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.className = 'primary';

      const save = node('button', 'Save to Tracker', actions);
      save.type = 'button';
      save.className = 'secondary';
      const feedback = node('p', '', card);
      feedback.setAttribute('role', 'status');
      save.addEventListener('click', () => {
        feedback.textContent = saveJobToTracker(job, url)
          ? 'Saved to Application Tracker.'
          : 'This job is already in your Application Tracker.';
      });
    }
    offset+=rows.length;status.textContent=offset?offset+' matching jobs displayed.':'No matching jobs are currently published.';
    more.classList.toggle('hidden',rows.length<20);
   }catch{if(ticket===generation)status.textContent='Jobs could not be loaded. Please try searching again.';}
 }
 async function start(){if(started)return;started=true;try{const categories=await read('job_categories',{select:'id,name',order:'name.asc'});for(const c of categories){const option=node('option',c.name,el('jobCategory'));option.value=c.id;}}catch{started=false;}search();}
 form.addEventListener('submit',e=>{e.preventDefault();if(el('jobMinPay').value!==''&&!el('jobPayPeriod').value){status.textContent='Choose a pay period to filter by minimum pay.';return;}search();});
 more.addEventListener('click',()=>search(true));
 document.querySelectorAll('[data-go="jobs"]').forEach(b=>b.addEventListener('click',start));
})();
