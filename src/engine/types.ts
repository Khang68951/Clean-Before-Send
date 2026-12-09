export type Severity = 'high' | 'medium' | 'info';

export interface FindingLocation {
  page?: number;
  slide?: number;
  sheet?: string;
  /** [x0, y0, x1, y1] in PDF user-space units, origin bottom-left. */
  bbox?: [number, number, number, number];
}

export interface Finding {
  /** Stable id, e.g. "pdf.text-under-box". */
  id: string;
  severity: Severity;
  /** Plain English, e.g. "Text is still readable under a black box". */
  title: string;
  /** One or two sentences: why this is risky. */
  explanation: string;
  location?: FindingLocation;
  /** Masked excerpt. Never the full sensitive value. */
  evidence?: string;
  fixable: boolean;
}

export interface Report {
  fileName: string;
  fileType: string;
  findings: Finding[];
  checkedAt: string;
  /** Leak types this tool did NOT check, shown to the user for honesty. */
  notChecked: string[];
  /** Label of the profile the severities were set for, if not the general one. */
  profile?: string;
}
