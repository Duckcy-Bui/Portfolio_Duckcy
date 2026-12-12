export type ThemeKey = 'dark' | 'light' | 'forest' | 'ocean' | 'sunset';

export type SourceRef =
  | 'profile' | 'about' | 'cv' | 'contact' | 'certificate' | 'game' | 'theme'
  | `skills:${string}` | `project:${string}` | `experience:${number}`;

export interface PanelLink {
  label: string;
  href: string;
  external?: boolean;
  download?: boolean;
}

export interface PanelContent {
  id: string;
  title: string;
  subtitle?: string;
  paragraphs: string[];
  tags?: string[];
  facts?: Array<{ label: string; value: string }>;
  sections?: Array<{ heading: string; items: string[] }>;
  links: PanelLink[];
  twoDHref: string;
  twoDLabel: string;
}

export interface PlaceholderSpec {
  shape: 'box' | 'cylinder' | 'cone' | 'sphere' | 'tower' | 'duck';
  color: string;
}

export interface RoomObjectDef {
  id: string;
  label: string;
  kind: 'duck' | 'prop' | 'theme' | 'game';
  sourceRef: SourceRef;
  model: string;
  placeholder: PlaceholderSpec;
  position: [number, number, number];
  rotationY: number;
  size: [number, number, number];
}
