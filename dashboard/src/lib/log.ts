// Log lines arrive as "<rfc3339>\t<stream>\t<text>".
export const logText = (l: string) => {
  const i = l.indexOf("\t");
  const j = i < 0 ? -1 : l.indexOf("\t", i + 1);
  return j < 0 ? l : l.slice(j + 1);
};

// `step`-stream lines are phase markers (prepare/deploy/finalize/live);
// they group the stream into collapsible sections instead of rendering as text.
export const logStream = (l: string) => {
  const i = l.indexOf("\t");
  const j = i < 0 ? -1 : l.indexOf("\t", i + 1);
  return j < 0 ? "" : l.slice(i + 1, j);
};

export const logTime = (l: string) => {
  const i = l.indexOf("\t");
  return i < 0 ? "" : l.slice(0, i);
};

export interface LogSection {
  step: string | null;
  lines: string[];
}

export function groupLogLines(lines: string[]): LogSection[] {
  const sections: LogSection[] = [{ step: null, lines: [] }];
  for (const l of lines) {
    if (logStream(l) === "step") sections.push({ step: logText(l), lines: [] });
    else sections[sections.length - 1].lines.push(l);
  }
  return sections.filter((s) => s.step !== null || s.lines.length > 0);
}

export const isErrorLine = (l: string) =>
  logStream(l) === "stderr" || /\b(error|err!|fatal|panic|failed)\b/i.test(logText(l));
