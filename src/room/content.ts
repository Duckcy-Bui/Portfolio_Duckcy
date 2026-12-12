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
      const names = group.items.map(({ name }) => name);
      return {
        title: group.name,
        paragraphs: [group.description],
        sections: [{ heading: 'Skills', items: names }],
        tags: names,
        links: [],
        twoDHref: '/skills/',
      };
    }
    case 'project': {
      const project = projects.find(({ slug }) => slug === key);
      if (!project) break;
      return {
        title: project.name,
        paragraphs: [project.summary],
        facts: [
          { label: 'Category', value: project.category },
          { label: 'Role', value: project.role },
          { label: 'Period', value: project.period },
        ],
        sections: [{ heading: 'Tech stack', items: [...project.stack] }],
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
        paragraphs: [experience.description],
        facts: [
          { label: 'Role', value: experience.role },
          { label: 'Period', value: experience.period },
          { label: 'Location', value: experience.location },
          { label: 'Category', value: experience.category },
        ],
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
        paragraphs: [certificate.description],
        facts: [
          { label: 'Issuer', value: certificate.issuer },
          { label: 'Issued', value: certificate.issued },
        ],
        sections: [{ heading: 'Skills', items: [...certificate.skills] }],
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
  return Object.fromEntries(ROOM_OBJECTS.map((object) => {
    const { facts, sections, tags, ...panel } = buildPanel(object);
    const rows = facts?.filter(({ label, value }) => label.trim() && value.trim());
    const lists = sections
      ?.map(({ heading, items }) => ({ heading, items: items.filter((item) => item.trim()) }))
      .filter(({ heading, items }) => heading.trim() && items.length);
    return [object.id, {
      id: object.id, ...panel, twoDLabel: 'Xem bản 2D',
      ...(rows?.length && { facts: rows }),
      ...(lists?.length && { sections: lists }),
      ...(tags && { tags: tags.filter((tag) => tag.trim()) }),
    }];
  }));
}
