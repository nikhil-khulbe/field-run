/* global L */
// Text from the server is always set with textContent, never as HTML.
const $ = (selector) => document.querySelector(selector);

const STATUS = {
  ASSIGNED: { label: 'Assigned', color: '#64748b' },
  STARTED: { label: 'On the way', color: '#3b6cf6' },
  CHECKED_IN: { label: 'On site', color: '#c2740a' },
  COMPLETED: { label: 'Completed', color: '#139a62' },
  CANCELLED: { label: 'Cancelled', color: '#d23b3b' },
};
const isOpen = (job) => job.status !== 'COMPLETED' && job.status !== 'CANCELLED';

let tokens = null;
let agents = [];
let jobs = [];
let locations = [];
let filter = 'open';
let drawn = '';
let map;
let markers;
let fitted = false;

let toastTimer;
function say(text) {
  $('#message').textContent = text;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($('#message').textContent = ''), 5000);
}

function send(path, options) {
  return fetch(path, {
    ...options,
    headers: {
      'content-type': 'application/json',
      ...(tokens ? { authorization: `Bearer ${tokens.accessToken}` } : {}),
    },
  });
}

async function call(path, options = {}) {
  let res = await send(path, options);
  // The access token lasts 15 minutes: swap the refresh token for a new pair.
  if (res.status === 401 && tokens) {
    const renewed = await fetch('auth/refresh', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ refreshToken: tokens.refreshToken }),
    });
    if (!renewed.ok) return location.reload();
    tokens = await renewed.json();
    res = await send(path, options);
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw Object.assign(new Error(body.error || `HTTP ${res.status}`), { status: res.status });
  }
  return body;
}

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function agentName(id) {
  const email = agents.find((a) => a.id === id)?.email;
  if (!email) return 'unknown';
  // Demo addresses end in a random code that means nothing to the visitor.
  return email.endsWith('@fieldrun.demo') ? email.split('-')[0] : email.split('@')[0];
}

function agentOptions(selected) {
  return agents.map((agent) => {
    const option = element('option', agentName(agent.id));
    option.value = agent.id;
    option.selected = agent.id === selected;
    return option;
  });
}

const explain = (error) =>
  error.message === 'DEMO_LIMIT' ? 'The demo allows up to 30 jobs.' : error.message;

async function change(jobId, body) {
  try {
    await call(`admin/jobs/${jobId}`, { method: 'PATCH', body: JSON.stringify(body) });
  } catch (error) {
    say(explain(error));
  }
  drawn = '';
  await refresh();
}

function show(job) {
  map.flyTo([job.lat, job.lng], 16, { duration: 0.8 });
}

function jobCard(job) {
  const item = element('li', '', 'job');
  item.onclick = (event) => {
    if (!event.target.closest('select, .cancel, .view-proof')) show(job);
  };

  const top = element('div', '', 'top');
  const title = element('button', job.title, 'title');
  title.type = 'button';
  const chip = element('span', STATUS[job.status].label, 'chip');
  chip.style.setProperty('--tone', STATUS[job.status].color);
  top.append(title, chip);

  const count = job.notes.length;
  const notes = count ? ` · ${count} note${count > 1 ? 's' : ''}` : '';
  item.append(
    top,
    element('p', `${job.customerName} · ${job.address}`),
    element('p', `Agent: ${agentName(job.assignedTo)}${notes}`),
  );

  if (job.hasProof) {
    const view = element('button', 'View proof', 'view-proof');
    view.type = 'button';
    view.onclick = () => openProof(job);
    item.append(view);
  }

  if (isOpen(job)) {
    const controls = element('div', '', 'controls');
    const select = element('select');
    select.setAttribute('aria-label', `Agent for ${job.title}`);
    select.append(...agentOptions(job.assignedTo));
    select.onchange = () => {
      select.blur();
      change(job.id, { assignedTo: select.value });
    };

    // Two clicks, so a job is not cancelled by accident.
    const cancel = element('button', 'Cancel job', 'cancel');
    cancel.type = 'button';
    cancel.onclick = () => {
      if (cancel.classList.contains('armed')) return change(job.id, { status: 'CANCELLED' });
      cancel.classList.add('armed');
      cancel.textContent = 'Confirm cancel';
      setTimeout(() => {
        cancel.classList.remove('armed');
        cancel.textContent = 'Cancel job';
      }, 4000);
    };
    controls.append(select, cancel);
    item.append(controls);
  }
  return item;
}

function proofImage(url, caption, className) {
  const figure = element('figure', '', className);
  const link = element('a');
  link.href = url;
  link.target = '_blank';
  link.rel = 'noreferrer';
  const image = element('img');
  image.src = url;
  image.alt = caption;
  image.onerror = () => link.replaceWith(element('p', 'This image could not be loaded.'));
  link.append(image);
  figure.append(link, element('figcaption', caption));
  return figure;
}

async function openProof(job) {
  try {
    const proof = await call(`admin/jobs/${job.id}/proof`);
    const done = new Date(proof.completedAt).toLocaleString();
    $('#proof-when').textContent = `${job.title} · ${job.customerName} · ${done}`;
    const images = proof.photos.map((url, i) => proofImage(url, `Photo ${i + 1}`, 'photo'));
    if (proof.signature) {
      images.push(proofImage(proof.signature, 'Customer signature', 'signature'));
    }
    $('#proof-images').replaceChildren(
      ...(images.length ? images : [element('p', 'No images are available for this job.')]),
    );
    $('#proof').showModal();
  } catch (error) {
    say(error.message);
  }
}

function renderList() {
  const query = $('#search').value.trim().toLowerCase();
  const visible = jobs.filter(
    (job) =>
      (filter === 'all' || isOpen(job) === (filter === 'open')) &&
      `${job.title} ${job.customerName} ${job.address}`.toLowerCase().includes(query),
  );
  $('#jobs').replaceChildren(
    ...(visible.length ? visible.map(jobCard) : [element('li', 'No jobs to show.', 'empty')]),
  );
}

function renderMap() {
  markers.clearLayers();
  for (const job of jobs) {
    L.circleMarker([job.lat, job.lng], {
      radius: 9,
      color: '#fff',
      weight: 3,
      fillColor: STATUS[job.status].color,
      fillOpacity: 1,
    })
      .bindTooltip(element('span', `${job.title} · ${STATUS[job.status].label}`))
      .addTo(markers);
  }
  for (const spot of locations) {
    const name = agentName(spot.agentId);
    const seen = new Date(spot.recordedAt).toLocaleTimeString();
    const badge = element('div', name.slice(0, 2).toUpperCase(), 'agent');
    badge.style.width = '34px';
    badge.style.height = '34px';
    const icon = L.divIcon({ className: '', iconSize: [34, 34], html: badge });
    L.marker([spot.lat, spot.lng], { icon, zIndexOffset: 1000 })
      .bindTooltip(element('span', `${name}, seen ${seen}`))
      .addTo(markers);
  }
}

async function refresh() {
  const [jobsBody, locationsBody] = await Promise.all([
    call('admin/jobs'),
    call('admin/agents/locations'),
  ]);
  jobs = jobsBody.jobs;
  locations = locationsBody.locations;

  // Redrawing closes an open dropdown, so only do it when something changed.
  const snapshot = JSON.stringify([jobs, locations]);
  if (snapshot === drawn || document.activeElement?.tagName === 'SELECT') return;
  drawn = snapshot;

  $('#stat-open').textContent = jobs.filter(isOpen).length;
  $('#stat-site').textContent = jobs.filter((j) => j.status === 'CHECKED_IN').length;
  $('#stat-done').textContent = jobs.filter((j) => j.status === 'COMPLETED').length;
  renderList();
  renderMap();
  if (!fitted && jobs.length) {
    map.fitBounds(L.latLngBounds(jobs.map((j) => [j.lat, j.lng])).pad(0.2));
    fitted = true;
  }
}

function openCreate(position) {
  const dialog = $('#create');
  const form = dialog.querySelector('form');
  form.reset();
  form.assignedTo.replaceChildren(...agentOptions());
  $('#create-where').textContent =
    `Pinned at ${position.lat.toFixed(5)}, ${position.lng.toFixed(5)}`;
  dialog.onclose = async () => {
    if (dialog.returnValue !== 'save') return;
    try {
      await call('admin/jobs', {
        method: 'POST',
        body: JSON.stringify({
          ...Object.fromEntries(new FormData(form)),
          lat: position.lat,
          lng: position.lng,
          scheduledFor: new Date().toISOString(),
        }),
      });
      await refresh();
    } catch (error) {
      say(explain(error));
    }
  };
  dialog.returnValue = '';
  dialog.showModal();
}

function openBoard() {
  $('#login').hidden = true;
  $('#board').hidden = false;
  map = L.map('map', { zoomControl: false }).setView([28.6139, 77.209], 13);
  L.control.zoom({ position: 'bottomright' }).addTo(map);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '© OpenStreetMap contributors',
  }).addTo(map);
  markers = L.layerGroup().addTo(map);
  map.on('click', (e) => openCreate(e.latlng.wrap()));
}

function loginError(error) {
  if (error.status === 401) return 'Wrong email or password.';
  if (error.status === 429) return 'Too many attempts. Wait a few minutes and try again.';
  if (error.status) return 'Check the email and try again.';
  if (error instanceof TypeError) return 'Cannot reach the server.';
  return error.message;
}

async function enter(session) {
  tokens = session;
  agents = (await call('admin/agents')).agents;
  openBoard();
  await refresh();
  setInterval(() => refresh().catch((error) => say(error.message)), 15000);
}

// The button only appears on a server that runs in demo mode.
fetch('demo')
  .then((res) => ($('#demo').hidden = !res.ok))
  .catch(() => {});

$('#try-demo').onclick = async () => {
  const button = $('#try-demo');
  button.disabled = true;
  button.textContent = 'Setting up your demo…';
  $('#login-error').textContent = '';
  try {
    const demo = await call('demo/session', { method: 'POST', body: '{}' });
    $('#demo-email').textContent = demo.agent.user.email;
    $('#demo-password').textContent = demo.password;
    $('#demo-info').hidden = false;
    await enter(demo.dispatcher);
  } catch (error) {
    $('#login-error').textContent =
      error.status === 429 || error.status === 503
        ? 'The demo is busy. Please try again later.'
        : 'Could not start the demo. Please try again.';
  } finally {
    button.disabled = false;
    button.textContent = 'Try the demo';
  }
};

$('#reveal').onclick = () => {
  const input = $('#login-form').password;
  const reveal = input.type === 'password';
  input.type = reveal ? 'text' : 'password';
  $('#reveal').textContent = reveal ? 'Hide' : 'Show';
  $('#reveal').setAttribute('aria-pressed', String(reveal));
};

$('#login-form').onsubmit = async (event) => {
  event.preventDefault();
  const button = event.target.querySelector('[type=submit]');
  button.disabled = true;
  button.textContent = 'Signing in…';
  $('#login-error').textContent = '';
  try {
    const session = await call('auth/login', {
      method: 'POST',
      body: JSON.stringify(Object.fromEntries(new FormData(event.target))),
    });
    if (session.user.role !== 'DISPATCHER') throw new Error('This console is for dispatchers.');
    await enter(session);
  } catch (error) {
    $('#login-error').textContent = loginError(error);
  } finally {
    button.disabled = false;
    button.textContent = 'Sign in';
  }
};

$('#signout').onclick = () => location.reload();
$('#search').oninput = renderList;
for (const tab of document.querySelectorAll('[data-filter]')) {
  tab.onclick = () => {
    filter = tab.dataset.filter;
    for (const other of document.querySelectorAll('[data-filter]')) {
      other.setAttribute('aria-pressed', String(other === tab));
    }
    renderList();
  };
}
