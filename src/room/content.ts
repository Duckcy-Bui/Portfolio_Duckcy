import { certificates, experiences, profile, projects, skillGroups, themes } from '../data/portfolio';
import { ROOM_OBJECTS } from './registry';
import type { PanelContent, PanelLink, RoomObjectDef } from './types';

function contactLinks(): PanelLink[] {
  return [
    { label: 'Email', href: `mailto:${profile.email}` },
    { label: 'GitHub', href: profile.github, external: true },
    { label: 'LinkedIn', href: profile.linkedin, external: true },
    { label: 'Facebook', href: profile.facebook, external: true },
  ];
}

function buildPanel({ label, sourceRef }: RoomObjectDef): Omit<PanelContent, 'id' | 'twoDLabel'> {
  const [source, key] = sourceRef.split(':', 2);

  switch (source) {
    case 'profile':
      return {
        title: profile.brand,
        subtitle: profile.name,
        paragraphs: [profile.role, profile.summary],
        tags: [...profile.strengths],
        links: contactLinks(),
        twoDHref: '/',
      };
    case 'about':
      return {
        title: label,
        subtitle: profile.university,
        paragraphs: [`${profile.major} · ${profile.educationPeriod}`, profile.summary, profile.objective],
        links: [],
        twoDHref: '/about/',
      };
    case 'skills': {
      const group = skillGroups.find(({ id }) => id === key);
      if (!group) break;
      return {
        title: group.name,
        paragraphs: [group.description],
        tags: group.items.map(({ name }) => name),
        links: [],
        twoDHref: '/skills/',
      };
    }
    case 'project': {
      const project = projects.find(({ slug }) => slug === key);
      if (!project) break;
      return {
        title: project.name,
        subtitle: project.category,
        paragraphs: [project.summary, `${project.role} · ${project.period}`],
        tags: [...project.stack],
        links: [{ label: 'GitHub', href: project.github, external: true }],
        twoDHref: `/projects/${key}/`,
      };
    }
    case 'experience': {
      const experience = experiences[Number(key)];
      if (!experience) break;
      return {
        title: experience.organization,
        subtitle: experience.role,
        paragraphs: [experience.description, `${experience.period} · ${experience.location}`],
        tags: [experience.category],
        links: [],
        twoDHref: '/experience/',
      };
    }
    case 'certificate': {
      const certificate = certificates[0];
      if (!certificate) break;
      return {
        title: certificate.title,
        subtitle: `${certificate.issuer} · ${certificate.issued}`,
        paragraphs: [certificate.description],
        tags: [...certificate.skills],
        links: [{ label: 'View credential', href: certificate.url, external: true }],
        twoDHref: '/certificate/',
      };
    }
    case 'contact':
      return { title: label, paragraphs: [], links: contactLinks(), twoDHref: '/contact/' };
    case 'cv':
      return { title: label, paragraphs: [], links: [{ label, href: profile.cv, download: true }], twoDHref: '/' };
    case 'game':
      return { title: label, paragraphs: ['Play Cloud Rescue from the arcade.'], links: [], twoDHref: '/' };
    case 'theme':
      return { title: label, paragraphs: [], tags: themes.map(({ label }) => label), links: [], twoDHref: '/' };
  }

  throw new Error(`Missing portfolio data for room source: ${sourceRef}`);
}

// Chỉ gọi khi dựng trang để trình duyệt nhận nội dung khung đã được chọn lọc.
export function buildRoomContent(): Record<string, PanelContent> {
  return Object.fromEntries(ROOM_OBJECTS.map((object) => [
    object.id,
    { id: object.id, ...buildPanel(object), twoDLabel: 'Xem bản 2D' },
  ]));
}
