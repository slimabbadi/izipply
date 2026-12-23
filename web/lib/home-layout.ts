/** The sections of Home in their default order: the page itself, and the narrow column beside Waiting to hear. */
const DEFAULT_ORDER = {
  main: ['replies', 'conversation', 'found', 'suggestions', 'waiting'],
  side: ['due', 'sent', 'answers'],
} as const;

export type HomeArea = keyof typeof DEFAULT_ORDER;
export type HomeSectionId = (typeof DEFAULT_ORDER)[HomeArea][number];
export const HOME_AREAS: readonly HomeArea[] = ['main', 'side'];

export const HOME_SECTION_LABEL: Record<HomeSectionId, string> = {
  replies: 'Answers to confirm',
  conversation: 'In conversation',
  found: 'Found in your email',
  suggestions: 'Agent suggestions',
  waiting: 'Waiting to hear',
  due: 'Due soon',
  sent: 'Sent, last 14 days',
  answers: 'Latest answers',
};

/** Hiding one of these could cost the owner an answer, an interview or a deadline. */
const ALWAYS: ReadonlySet<HomeSectionId> = new Set(['replies', 'due']);
export const alwaysShown = (id: HomeSectionId) => ALWAYS.has(id);

export interface HomeSectionSetting {
  id: HomeSectionId;
  on: boolean;
}
export type HomeLayout = Record<HomeArea, HomeSectionSetting[]>;

/**
 * A saved or posted layout made safe: each known section once and in its own area, a section the layout doesn't know
 * at the end and shown. Whatever isn't a layout, such as one from the old widgets, reads as the default.
 */
export function parseHomeLayout(raw: unknown): HomeLayout {
  const source = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const area = (name: HomeArea): HomeSectionSetting[] => {
    const known: readonly HomeSectionId[] = DEFAULT_ORDER[name];
    const saved = new Map<HomeSectionId, boolean>();
    for (const entry of Array.isArray(source[name]) ? source[name] as unknown[] : []) {
      const { id, on } = (entry && typeof entry === 'object' ? entry : {}) as { id?: unknown; on?: unknown };
      const section = known.find((one) => one === id);
      if (section && !saved.has(section)) saved.set(section, on !== false || alwaysShown(section));
    }
    for (const id of known) if (!saved.has(id)) saved.set(id, true);
    return [...saved].map(([id, on]) => ({ id, on }));
  };
  return { main: area('main'), side: area('side') };
}

export const DEFAULT_HOME_LAYOUT = parseHomeLayout(null);

export const hiddenSections = (layout: HomeLayout): ReadonlySet<HomeSectionId> =>
  new Set(HOME_AREAS.flatMap((area) => layout[area]).filter((section) => !section.on).map((section) => section.id));
