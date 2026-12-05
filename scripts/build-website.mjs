/**
 * Builds PAL's public website (Audit & Plan v5.0 §11) as plain static pages
 * in site/, for Firebase Hosting. No framework, no tracking, no cookies.
 *
 * Honesty rules (blueprint §11): no testimonials, client logos, certifications,
 * customer counts or results until they are real. No prices. A contact detail
 * appears only when it is filled in config/website.json.
 *
 *   node scripts/build-website.mjs
 */
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1')), '..');
const cfg = JSON.parse(fs.readFileSync(path.join(root, 'config/website.json'), 'utf8'));
const out = path.join(root, 'site');
const BASE = cfg.base_url.replace(/\/$/, '');
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

if (cfg.email && !/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(cfg.email)) throw new Error('config/website.json: email is not valid');
if (cfg.whatsapp && !/^\+\d{8,15}$/.test(cfg.whatsapp)) throw new Error('config/website.json: whatsapp must look like +256700000000');
if (cfg.booking_url && !/^https:\/\//.test(cfg.booking_url)) throw new Error('config/website.json: booking_url must start with https://');

const NAV = [
  ['/services', 'Services'],
  ['/about', 'About'],
  ['/contact', 'Contact'],
];

const SERVICES = {
  automation: {
    path: '/automation',
    name: 'PAL Automation',
    short: 'Booking, reminders, follow-ups and connected tools, so fewer enquiries slip through.',
    title: 'Booking and follow-up automation for clinics and service businesses',
    intro: 'Most small businesses lose time between the first enquiry and the booked appointment: calls go unanswered, messages wait, and follow-ups depend on someone remembering. PAL Automation sets up the systems that handle those steps for you.',
    problems: [
      'Customers can only book by phone, and calls are missed during busy hours.',
      'Enquiries arrive on WhatsApp, email, Facebook and the website, and nobody sees them all in one place.',
      'Reminders and follow-ups are sent by hand, or not at all, so no-shows and lost quotes go unnoticed.',
      'Your booking tool, calendar, CRM and invoicing don\'t talk to each other, so data is typed twice.',
    ],
    builds: ['Online booking connected to your real calendar', 'Automatic confirmations and reminders by SMS, email or WhatsApp', 'One inbox or CRM for enquiries from every channel', 'Follow-up sequences for quotes and missed appointments', 'Integrations between the tools you already pay for'],
  },
  intelligence: {
    path: '/intelligence',
    name: 'PAL Intelligence',
    short: 'AI assistants that answer enquiries and book appointments on WhatsApp, your website or the phone.',
    title: 'AI assistants for enquiries and appointments',
    intro: 'Customers expect a reply in minutes, including evenings and weekends. PAL Intelligence builds AI assistants that answer common questions, collect the details your team needs, and book appointments, and hand the conversation to a person when they should.',
    problems: [
      'Enquiries after hours wait until the next morning.',
      'Staff spend hours answering the same questions about prices, opening times and availability.',
      'New enquiries are not qualified, so your team calls people who were never a fit.',
      'There is no record of what customers asked, so patterns are missed.',
    ],
    builds: ['WhatsApp and website assistants trained on your own information', 'AI receptionists that answer calls and book appointments', 'Enquiry qualification with a clear hand-over to your team', 'Clear limits: the assistant says when it does not know, and passes the customer to a person'],
  },
  digital: {
    path: '/digital',
    name: 'PAL Digital',
    short: 'Websites and booking pages that turn visitors into enquiries.',
    title: 'Websites and booking pages that bring in enquiries',
    intro: 'A website should make it easy for the right customer to contact you or book. PAL Digital builds fast, mobile-first websites and landing pages with one clear next step for the visitor.',
    problems: [
      'The website is slow or hard to use on a phone.',
      'Visitors can\'t tell what you offer, where you are, or how to book.',
      'There is no way to book or enquire online, only a phone number.',
      'Search engines show outdated details, or don\'t show the business at all.',
    ],
    builds: ['Mobile-first websites and service pages', 'Online booking and enquiry forms connected to your systems', 'Search basics: page titles, descriptions, Google Business details', 'Client portals and small web apps when a site is not enough'],
  },
};

const STEPS = [
  ['A 20-minute call', 'You tell us how enquiries, bookings and follow-ups work today. No preparation needed.'],
  ['A short written summary', 'What we found, what we would change first, and why. You can use it whether or not you work with us.'],
  ['A clear proposal', 'A fixed scope, timeline and price for the first step, agreed before any work starts.'],
  ['Build and hand-over', 'We build, test with your team, and show you how everything works. You own your accounts and data.'],
];

function contactLinks() {
  const items = [];
  if (cfg.booking_url) items.push(`<a class="btn" href="${esc(cfg.booking_url)}" rel="noopener">Book a 20-minute call</a>`);
  if (cfg.email) items.push(`<a class="btn ${items.length ? 'btn-ghost' : ''}" href="mailto:${esc(cfg.email)}?subject=${encodeURIComponent('A 20-minute call')}">Email ${esc(cfg.email)}</a>`);
  if (cfg.whatsapp) items.push(`<a class="btn btn-ghost" href="https://wa.me/${esc(cfg.whatsapp.slice(1))}" rel="noopener">WhatsApp ${esc(cfg.whatsapp)}</a>`);
  return items;
}

function page({ route, title, description, body, schema }) {
  const url = `${BASE}${route === '/' ? '/' : route}`;
  const nav = NAV.map(([href, label]) => `<a href="${href}"${href === route ? ' aria-current="page"' : ''}>${label}</a>`).join('');
  const ld = schema ? `<script type="application/ld+json">${JSON.stringify(schema)}</script>` : '';
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<link rel="canonical" href="${url}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:type" content="website">
<meta property="og:url" content="${url}">
<link rel="stylesheet" href="/styles.css">
${ld}
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<header class="top"><div class="wrap bar"><a class="brand" href="/">PAL <span>Technologies</span></a><nav aria-label="Main">${nav}<a class="btn btn-sm" href="/contact">Book a call</a></nav></div></header>
<main id="main">${body}</main>
<footer class="foot"><div class="wrap cols">
<div><p class="brand">PAL <span>Technologies</span></p><p class="muted">Automation, AI assistants and websites for clinics and service businesses.</p></div>
<div><p class="h">Services</p>${Object.values(SERVICES).map((s) => `<a href="${s.path}">${s.name}</a>`).join('')}</div>
<div><p class="h">Company</p><a href="/about">About</a><a href="/contact">Contact</a><a href="/privacy">Privacy notice</a><a href="/terms">Terms of use</a></div>
</div><div class="wrap"><p class="muted small">&copy; ${new Date().getUTCFullYear()} ${esc(cfg.name)}</p></div></footer>
</body>
</html>
`;
}

const cta = (lead = 'Start with a 20-minute call about how your enquiries and bookings work today.') =>
  `<section class="band"><div class="wrap center"><h2>See where your next improvement is</h2><p>${lead}</p><a class="btn" href="/contact">Book a 20-minute call</a></div></section>`;

const org = {
  '@context': 'https://schema.org',
  '@type': 'ProfessionalService',
  name: cfg.name,
  url: `${BASE}/`,
  description: 'Workflow automation, AI assistants and websites for clinics and service businesses.',
  areaServed: cfg.markets,
  ...(cfg.email ? { email: cfg.email } : {}),
  ...(cfg.whatsapp ? { telephone: cfg.whatsapp } : {}),
};

const pages = [];

pages.push({
  route: '/',
  file: 'index.html',
  title: 'PAL Technologies | Automation, AI assistants and websites for service businesses',
  description: 'PAL Technologies helps dental clinics and service businesses answer every enquiry, fill the calendar and follow up on time, with booking automation, AI assistants and websites.',
  schema: org,
  body: `
<section class="hero"><div class="wrap">
<p class="eyebrow">For dental clinics, home-services businesses and growing service teams</p>
<h1>Answer every enquiry. Book more appointments. Follow up on time.</h1>
<p class="lead">PAL Technologies sets up the booking, follow-up and AI systems that small teams need when calls, messages and paperwork start to pile up.</p>
<div class="actions"><a class="btn" href="/contact">Book a 20-minute call</a><a class="btn btn-ghost" href="/services">See what we do</a></div>
</div></section>
<section><div class="wrap">
<h2>Three ways we help</h2>
<div class="grid3">${Object.values(SERVICES).map((s) => `<a class="card" href="${s.path}"><h3>${s.name}</h3><p>${s.short}</p><span class="more">Learn more</span></a>`).join('')}</div>
</div></section>
<section class="alt"><div class="wrap">
<h2>Problems we are asked to fix</h2>
<ul class="ticks">
<li>Patients and customers can only book by phone, and calls are missed when the team is busy.</li>
<li>Enquiries arrive on WhatsApp, email and social media, and some are never answered.</li>
<li>Reminders and follow-ups depend on someone remembering.</li>
<li>A new branch or a bigger team means the old way of booking no longer keeps up.</li>
</ul>
</div></section>
<section><div class="wrap">
<h2>How a project runs</h2>
<ol class="steps">${STEPS.map(([h, p]) => `<li><h3>${h}</h3><p>${p}</p></li>`).join('')}</ol>
</div></section>
${cta()}`,
});

pages.push({
  route: '/services',
  file: 'services.html',
  title: 'Services | PAL Technologies',
  description: 'PAL Automation, PAL Intelligence and PAL Digital: booking and follow-up automation, AI assistants, and websites for service businesses.',
  schema: org,
  body: `
<section class="hero small"><div class="wrap"><h1>Services</h1><p class="lead">We start with the step that costs you the most time today, and build from there.</p></div></section>
<section><div class="wrap">${Object.values(SERVICES)
    .map((s) => `<div class="row"><div><h2>${s.name}</h2><p>${s.short}</p></div><ul class="ticks">${s.builds.slice(0, 3).map((b) => `<li>${b}</li>`).join('')}</ul><a class="btn btn-ghost" href="${s.path}">More about ${s.name}</a></div>`)
    .join('')}</div></section>
${cta()}`,
});

for (const s of Object.values(SERVICES)) {
  pages.push({
    route: s.path,
    file: `${s.path.slice(1)}.html`,
    title: `${s.name} | ${s.title}`,
    description: `${s.short} ${s.intro.split('. ')[0]}.`.slice(0, 160),
    schema: { '@context': 'https://schema.org', '@type': 'Service', name: s.name, description: s.short, provider: { '@type': 'Organization', name: cfg.name, url: `${BASE}/` }, areaServed: cfg.markets },
    body: `
<section class="hero small"><div class="wrap"><p class="eyebrow">${s.name}</p><h1>${s.title}</h1><p class="lead">${s.intro}</p></div></section>
<section><div class="wrap two">
<div><h2>Problems it solves</h2><ul class="ticks">${s.problems.map((p) => `<li>${p}</li>`).join('')}</ul></div>
<div><h2>What we build</h2><ul class="ticks">${s.builds.map((p) => `<li>${p}</li>`).join('')}</ul></div>
</div></section>
<section class="alt"><div class="wrap"><h2>How a project runs</h2><ol class="steps">${STEPS.map(([h, p]) => `<li><h3>${h}</h3><p>${p}</p></li>`).join('')}</ol></div></section>
${cta(`The first step is a 20-minute call. We'll look at how this works for you today and suggest one or two changes.`)}`,
  });
}

pages.push({
  route: '/about',
  file: 'about.html',
  title: 'About PAL Technologies',
  description: 'PAL Technologies builds automation, AI assistants and websites for clinics and service businesses, starting with the problem, not the tool.',
  schema: org,
  body: `
<section class="hero small"><div class="wrap"><h1>About PAL Technologies</h1><p class="lead">We help small and growing service businesses handle more customers without adding more admin.</p></div></section>
<section><div class="wrap prose">
<h2>How we work</h2>
<p>We start with how your business runs today: how customers find you, how they book, and what happens after. Then we fix the step that costs you the most time or the most customers, with the simplest system that works.</p>
<p>We work with dental clinics, home-services businesses and other service teams in Africa and internationally, including ${cfg.markets.slice(0, -1).join(', ')} and ${cfg.markets.at(-1)}.</p>
<h2>What you can expect</h2>
<ul class="ticks">
<li>A clear written scope and price before any work starts.</li>
<li>Plain explanations, without jargon.</li>
<li>You own your accounts, data and the systems we build.</li>
<li>Honest advice, including when you don't need us.</li>
</ul>
<h2>Our three services</h2>
<p>${Object.values(SERVICES).map((s) => `<a href="${s.path}">${s.name}</a>`).join(', ')}.</p>
</div></section>
${cta()}`,
});

const links = contactLinks();
pages.push({
  route: '/contact',
  file: 'contact.html',
  title: 'Contact PAL Technologies | Book a 20-minute call',
  description: 'Book a 20-minute call with PAL Technologies about your bookings, enquiries and follow-ups.',
  schema: org,
  body: `
<section class="hero small"><div class="wrap"><h1>Book a 20-minute call</h1><p class="lead">Tell us a little about your business and how customers book with you today. We reply as soon as we can.</p></div></section>
<section><div class="wrap prose">
${links.length ? `<div class="actions">${links.join('')}</div>` : '<p class="note">Contact details are being set up. Please check back soon.</p>'}
<h2>What happens on the call</h2>
<p>We ask how enquiries, bookings and follow-ups work today, and where time is lost. If we can help, we send a short written summary afterwards. If we can't, we say so.</p>
<p class="muted small">We use the details you send only to reply to you. See our <a href="/privacy">privacy notice</a>.</p>
</div></section>`,
});

pages.push({
  route: '/privacy',
  file: 'privacy.html',
  title: 'Privacy notice | PAL Technologies',
  description: 'How PAL Technologies collects, uses and protects personal information.',
  body: `
<section class="hero small"><div class="wrap"><h1>Privacy notice</h1><p class="lead">Last updated ${esc(cfg.privacy_updated)}.</p></div></section>
<section><div class="wrap prose">
<p>This notice explains how ${esc(cfg.name)} ("PAL", "we") handles personal information. It is written to meet the Uganda Data Protection and Privacy Act 2019, South Africa's Protection of Personal Information Act 2013 (POPIA), Kenya's Data Protection Act 2019, and the UK and EU General Data Protection Regulation.</p>
<h2>What we collect</h2>
<ul>
<li><strong>What you send us:</strong> your name, business, email address, phone number and message when you contact us or book a call.</li>
<li><strong>Public business contact details:</strong> when we contact a business, we use contact details the business publishes itself, such as the email address or WhatsApp number on its website or its Google Maps listing, together with public information about the business (for example a news post about a new branch). We do not buy contact lists, and we do not use personal numbers or addresses that a business has not published.</li>
<li><strong>Technical data:</strong> our hosting provider keeps standard server logs (such as IP address and pages requested) for security. This website uses no advertising or analytics cookies.</li>
</ul>
<h2>Why we use it</h2>
<ul>
<li>To reply to you and provide the services you ask for (to take steps at your request, or to perform a contract).</li>
<li>To contact businesses about services relevant to them, in small numbers and by hand (our legitimate interest in offering business services). Every message says who we are and how to opt out.</li>
<li>To keep records we are required to keep by law.</li>
</ul>
<h2>Opting out</h2>
<p>If you reply "no", ask us to stop, or ask to be removed, we stop contacting you straight away and add your details to our do-not-contact list so it does not happen again.</p>
<h2>Who we share it with</h2>
<p>We do not sell personal information. We use service providers to run our business, such as Google (Google Workspace for email, Firebase for hosting and data storage). They process information on our behalf under their data-protection terms, and some of them store data outside your country, with the safeguards those terms provide.</p>
<h2>How long we keep it</h2>
<p>We keep enquiries and business correspondence for as long as needed to deal with them and for our records, and do-not-contact entries for as long as needed to respect your request. We delete or anonymise information we no longer need.</p>
<h2>Your rights</h2>
<p>You can ask to see the personal information we hold about you, to correct it, to delete it, or to object to or restrict how we use it. ${cfg.email ? `Email <a href="mailto:${esc(cfg.email)}">${esc(cfg.email)}</a>.` : 'Contact us through the details on our <a href="/contact">contact page</a>.'} We reply within 30 days.</p>
<p>You can also complain to your data-protection authority: the Personal Data Protection Office (Uganda), the Information Regulator (South Africa), the Office of the Data Protection Commissioner (Kenya), the Information Commissioner's Office (UK), or your local authority in the EU.</p>
<h2>Security</h2>
<p>Access to our records is limited to people who need it and protected by sign-in. Our database refuses direct access from browsers.</p>
<h2>Changes</h2>
<p>We will update this notice when our practices change, and show the date at the top.</p>
</div></section>`,
});

pages.push({
  route: '/terms',
  file: 'terms.html',
  title: 'Terms of use | PAL Technologies',
  description: 'Terms for using the PAL Technologies website.',
  body: `
<section class="hero small"><div class="wrap"><h1>Terms of use</h1><p class="lead">Last updated ${esc(cfg.privacy_updated)}.</p></div></section>
<section><div class="wrap prose">
<p>These terms cover your use of this website. Work we do for clients is covered by a separate written agreement.</p>
<h2>Information on this site</h2>
<p>We describe our services as accurately as we can, but the information here is general and is not a quote, an offer or professional advice for your situation. Scope, price and timelines are agreed in writing before any work starts.</p>
<h2>Demonstrations</h2>
<p>Any demonstration we show is labelled as a demonstration. It uses sample information and does not describe a real client.</p>
<h2>Links</h2>
<p>We are not responsible for the content of other websites we link to.</p>
<h2>Liability</h2>
<p>We are not liable for loss caused by relying on general information on this website, as far as the law allows.</p>
<h2>Privacy</h2>
<p>See our <a href="/privacy">privacy notice</a>.</p>
</div></section>`,
});

pages.push({
  route: '/404',
  file: '404.html',
  title: 'Page not found | PAL Technologies',
  description: 'This page does not exist.',
  body: `<section class="hero small"><div class="wrap"><h1>Page not found</h1><p class="lead">That page doesn't exist. <a href="/">Go to the home page</a>.</p></div></section>`,
});

const css = `
:root{--ink:#0F172A;--ink2:#475569;--muted:#64748B;--line:#E2E8F0;--bg:#FFFFFF;--bg2:#F8FAFC;--brand:#1D4ED8;--brand2:#1E40AF;--tint:#EFF6FF}
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%}
body{margin:0;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;color:var(--ink);background:var(--bg);line-height:1.6;font-size:17px}
a{color:var(--brand)}a:hover{color:var(--brand2)}
.wrap{max-width:1080px;margin:0 auto;padding:0 20px}
.skip{position:absolute;left:-999px}.skip:focus{left:12px;top:12px;background:#fff;padding:8px 12px;z-index:9}
.top{border-bottom:1px solid var(--line);background:#fff;position:sticky;top:0;z-index:5}
.bar{display:flex;align-items:center;justify-content:space-between;gap:16px;min-height:64px;flex-wrap:wrap}
.brand{font-weight:800;font-size:19px;color:var(--ink);text-decoration:none;letter-spacing:-.01em}.brand span{font-weight:500;color:var(--ink2)}
nav{display:flex;align-items:center;gap:18px;flex-wrap:wrap}nav a{color:var(--ink2);text-decoration:none;font-size:15px}nav a[aria-current]{color:var(--ink);font-weight:600}
.btn{display:inline-block;background:var(--brand);color:#fff!important;text-decoration:none;font-weight:600;padding:12px 20px;border-radius:10px;border:1px solid var(--brand)}
.btn:hover{background:var(--brand2)}.btn-ghost{background:#fff;color:var(--brand)!important}.btn-ghost:hover{background:var(--tint)}.btn-sm{padding:8px 14px;font-size:14px}
.hero{padding:72px 0 56px;background:linear-gradient(180deg,var(--tint),#fff)}.hero.small{padding:48px 0 32px}
h1{font-size:clamp(30px,5vw,48px);line-height:1.15;letter-spacing:-.02em;margin:.2em 0 .4em;max-width:820px}
h2{font-size:clamp(22px,3vw,28px);letter-spacing:-.01em;margin:0 0 .6em}h3{font-size:19px;margin:0 0 .3em}
.lead{font-size:clamp(17px,2vw,20px);color:var(--ink2);max-width:720px}.eyebrow{color:var(--brand);font-weight:600;font-size:14px;text-transform:uppercase;letter-spacing:.06em;margin:0}
.actions{display:flex;gap:12px;flex-wrap:wrap;margin:24px 0}
section{padding:56px 0}.alt{background:var(--bg2)}.band{background:var(--ink);color:#fff}.band p{color:#CBD5E1}.center{text-align:center}.band .btn{margin-top:8px}
.grid3{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:20px}
.card{display:block;border:1px solid var(--line);border-radius:14px;padding:24px;text-decoration:none;color:var(--ink);background:#fff}.card:hover{border-color:#BFDBFE;background:var(--tint)}.card p{color:var(--ink2)}.more{color:var(--brand);font-weight:600}
.ticks{padding:0;list-style:none}.ticks li{padding-left:28px;position:relative;margin:.55em 0;color:var(--ink2)}.ticks li:before{content:"";position:absolute;left:4px;top:.55em;width:10px;height:10px;border-radius:50%;background:var(--brand)}
.steps{list-style:none;padding:0;display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:20px;counter-reset:s}
.steps li{border:1px solid var(--line);border-radius:14px;padding:20px;background:#fff;counter-increment:s}.steps li:before{content:counter(s);display:inline-flex;width:30px;height:30px;border-radius:50%;background:var(--tint);color:var(--brand);font-weight:700;align-items:center;justify-content:center;margin-bottom:8px}.steps p{color:var(--ink2);margin:0}
.two{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:32px}
.row{border-bottom:1px solid var(--line);padding:28px 0;display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:20px;align-items:start}.row p{color:var(--ink2)}
.prose{max-width:760px}.prose p,.prose li{color:var(--ink2)}.prose h2{margin-top:1.6em}
.note{background:var(--bg2);border:1px solid var(--line);border-radius:10px;padding:14px 16px}
.foot{border-top:1px solid var(--line);padding:40px 0 24px;background:var(--bg2)}.cols{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:24px}.foot a{display:block;color:var(--ink2);text-decoration:none;margin:.3em 0}.foot .h{font-weight:700;margin:0 0 .4em}
.muted{color:var(--muted)}.small{font-size:14px}
:focus-visible{outline:3px solid #93C5FD;outline-offset:2px}
`;

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
for (const p of pages) fs.writeFileSync(path.join(out, p.file), page(p));
fs.writeFileSync(path.join(out, 'styles.css'), css.trim() + '\n');
const listed = pages.filter((p) => p.route !== '/404');
fs.writeFileSync(
  path.join(out, 'sitemap.xml'),
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${listed.map((p) => `  <url><loc>${BASE}${p.route === '/' ? '/' : p.route}</loc></url>`).join('\n')}\n</urlset>\n`
);
fs.writeFileSync(path.join(out, 'robots.txt'), `User-agent: *\nAllow: /\nSitemap: ${BASE}/sitemap.xml\n`);
console.log(`Built ${pages.length} pages into site/.${links.length ? '' : ' Warning: no contact details in config/website.json yet; the contact page says they are being set up.'}`);
