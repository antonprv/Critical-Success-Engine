/** A project-local SFC bundle used by the designer and its isolated player. */
export interface FComponentBundle { Modules: Record<string, string>; Styles: string[]; Entries: string[]; }

/** @deprecated Use FComponentBundle. */
export type { FComponentBundle as ComponentBundle };
