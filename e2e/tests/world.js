import fs from 'node:fs';
import { PUBLIC_PAGES, api, newMember, upload } from './helpers.js';

// Content that breaks layouts on phones: long names, words with no place to wrap, bare links and big photos.
const LONG_NAME = 'Aanya Venkataraghavan-Subramaniam Iyer';
const LONG_WORD = 'Supercalifragilisticexpialidocious-adaptive-reuse-thesis-final-v12.pdf';
const LONG_LINK = 'https://www.example.org/architecture/heritage/stepwells/rajasthan/chand-baori/measured-drawings?sheet=12&scale=1-100';
const PHOTO = () => new File([fs.readFileSync(new URL('../../frontend/assets/play-store-icon-512.png', import.meta.url))], 'site.png', { type: 'image/png' });
const SPLASH = () => new File([fs.readFileSync(new URL('../../frontend/assets/splash.png', import.meta.url))], 'wide.png', { type: 'image/png' });

/**
 * Two connected members with a full, deliberately awkward set of content (posts with photos, a project, a job, a firm,
 * an event, a community, a question, a conversation), and every app address with real ids to visit.
 */
export async function seedWorld() {
  const run = Date.now().toString(36);
  const [me, friend] = await Promise.all([newMember(LONG_NAME), newMember(`Rohit Kumar ${run}`)]);

  await api('PATCH', '/users/me', {
    token: me.token,
    body: {
      headline: 'Final-year B.Arch student · conservation, adaptive reuse and climate-responsive housing in hot-dry regions',
      bio: `Documenting stepwells across Rajasthan. Drawings: ${LONG_LINK} ${LONG_WORD}`,
      location: 'Thiruvananthapuram, Kerala, India',
      website: LONG_LINK,
      skills: ['Rhino', 'Grasshopper', 'Revit', 'Measured drawings', 'Conservation', 'Daylight simulation'],
      software: ['AutoCAD', 'SketchUp', 'Lumion', 'Enscape', 'Adobe Illustrator'],
    },
  });
  await api('POST', `/connections/${friend.user._id}`, { token: me.token });
  await api('POST', `/connections/${me.user._id}/accept`, { token: friend.token });

  const post = await upload(me, '/posts', { text: `Site visit notes ${LONG_WORD} #adaptivereuseandconservationstudio ${LONG_LINK}`, images: PHOTO() });
  await upload(friend, '/posts', { text: 'Panorama from the jury hall', images: SPLASH() });
  await api('POST', `/posts/${post.post?._id ?? post._id}/comments`, { token: friend.token, body: { text: `Lovely! ${LONG_WORD}` } });

  const project = await upload(me, '/projects', {
    title: 'Adaptive reuse of the Chand Baori stepwell precinct as a climate-responsive community hub',
    description: `${LONG_WORD} ${LONG_LINK}`,
    year: '2026',
    category: 'Conservation',
    tools: 'Rhino,Revit,Grasshopper',
    images: PHOTO(),
  });
  const job = await api('POST', '/jobs', {
    token: friend.token,
    body: {
      title: 'Junior architect, conservation and adaptive-reuse projects across North India',
      type: 'full-time',
      company: 'Venkataraghavan Subramaniam Heritage Conservation Associates LLP',
      location: 'Thiruvananthapuram, Kerala',
      compensation: '₹45,000–₹60,000 a month',
      description: `${LONG_WORD}\n${LONG_LINK}`,
      skills: ['Revit', 'Measured drawings', 'Conservation', 'Site supervision'],
    },
  });
  const firm = await upload(me, '/firms', { name: `Studio Chand Baori Conservation Collective ${run}`, about: LONG_WORD, city: 'Jaipur', size: '11-50', website: LONG_LINK });
  const event = await api('POST', '/events', {
    token: me.token,
    body: {
      title: 'Measured drawing workshop: documenting stepwells, havelis and chhatris of Shekhawati',
      type: 'workshop',
      start: new Date(Date.now() + 7 * 864e5).toISOString(),
      venue: 'Department of Architecture and Planning, Indian Institute of Technology Roorkee',
      description: `${LONG_WORD} ${LONG_LINK}`,
    },
  });
  const community = await api('POST', '/communities', {
    token: me.token,
    body: { name: `Conservation ${run}`, about: `${LONG_WORD} ${LONG_LINK}`, topic: 'Design', rules: [{ title: 'Credit the drawings you share', detail: LONG_WORD }] },
  });
  const question = await api('POST', '/questions', {
    token: me.token,
    body: { title: 'How do you detail a lime-plaster junction against a new RCC frame?', body: `${LONG_WORD} ${LONG_LINK}`, subject: 'Design' },
  });
  const questionId = question.question?._id ?? question._id;
  await api('POST', `/questions/${questionId}/answers`, { token: friend.token, body: { body: `Use a breathable mesh. ${LONG_WORD}` } });
  await api('POST', `/messages/${me.user._id}`, { token: friend.token, body: { text: `Sent you the drawings ${LONG_LINK} ${LONG_WORD}` } });
  await api('POST', `/messages/${friend.user._id}`, { token: me.token, body: { text: 'Thanks! Looking now.' } });

  const id = (value, key) => value?.[key]?._id ?? value?._id;
  const memberPages = [
    '/',
    '/network',
    '/college',
    '/college/verify',
    '/jobs',
    '/jobs?tab=applied',
    '/jobs/new',
    `/jobs/${id(job, 'job')}`,
    `/jobs/${id(job, 'job')}/edit`,
    '/firms',
    '/firms/new',
    `/firms/${firm.firm?.slug ?? firm.slug}`,
    '/mentors',
    '/events',
    '/events/new',
    `/events/${id(event, 'event')}`,
    '/qa',
    `/qa/${questionId}`,
    '/reels',
    '/resources',
    '/messages',
    `/messages/${friend.user._id}`,
    '/notifications',
    '/saved',
    '/search?q=conservation',
    '/settings',
    '/help',
    '/more',
    '/communities',
    `/c/${community.community?.slug ?? community.slug}`,
    `/u/${me.user.username}`,
    `/u/${friend.user.username}`,
    '/projects/new',
    `/projects/${id(project, 'project')}`,
    `/posts/${id(post, 'post')}`,
    '/tags/adaptivereuseandconservationstudio',
    '/explore',
  ];
  // The job's owner sees its applicants page.
  const ownerPages = [`/jobs/${id(job, 'job')}/applicants`];
  const paths = {
    post: `/posts/${id(post, 'post')}`,
    job: `/jobs/${id(job, 'job')}`,
    project: `/projects/${id(project, 'project')}`,
    profile: `/u/${me.user.username}`,
    chat: `/messages/${friend.user._id}`,
  };
  return { me, friend, memberPages, ownerPages, publicPages: PUBLIC_PAGES, paths };
}
