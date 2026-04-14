/**
 * Format Metadata API deploy/retrieve failure payloads from jsforce / SDR (often only `status: "Failed"` otherwise).
 */

function normalizeOneOrMany<T>(x: T | T[] | undefined | null): T[] {
  if (x == null) {
    return [];
  }
  return Array.isArray(x) ? x : [x];
}

function pushComponentFailureLines(details: Record<string, unknown>, out: string[]): void {
  for (const f of normalizeOneOrMany(details.componentFailures as object | object[] | undefined)) {
    if (!f || typeof f !== 'object') {
      continue;
    }
    const c = f as Record<string, unknown>;
    const problem = c.problem;
    if (typeof problem !== 'string' || problem.length === 0) {
      continue;
    }
    const type = typeof c.componentType === 'string' ? c.componentType : undefined;
    const fullName =
      (typeof c.fullName === 'string' ? c.fullName : undefined) ??
      (typeof c.fileName === 'string' ? c.fileName : undefined);
    const head = [type, fullName].filter(Boolean).join(' ');
    out.push(head ? `${head}: ${problem}` : problem);
  }
}

function pushRetrieveMessages(response: Record<string, unknown>, out: string[]): void {
  const messages = response.messages;
  if (!Array.isArray(messages)) {
    return;
  }
  for (const m of messages) {
    if (!m || typeof m !== 'object') {
      continue;
    }
    const msg = m as Record<string, unknown>;
    const problem = msg.problem ?? msg.fileName;
    if (typeof problem === 'string' && problem.length > 0) {
      out.push(problem);
    }
  }
}

function pushRunTestFailureLines(details: Record<string, unknown>, out: string[]): void {
  const rtr = details.runTestResult;
  if (!rtr || typeof rtr !== 'object' || Array.isArray(rtr)) {
    return;
  }
  for (const f of normalizeOneOrMany((rtr as Record<string, unknown>).failures as object | object[] | undefined)) {
    if (!f || typeof f !== 'object') {
      continue;
    }
    const t = f as Record<string, unknown>;
    const name = typeof t.name === 'string' ? t.name : typeof t.methodName === 'string' ? t.methodName : 'test';
    const msg = t.message;
    if (typeof msg === 'string' && msg.length > 0) {
      out.push(`${name}: ${msg}`);
    }
  }
}

function deployFailureFallback(r: Record<string, unknown>): string {
  const st = r.status;
  if (typeof st === 'string' && st.length > 0) {
    return st === 'Failed'
      ? 'Failed (no errorMessage or componentFailures in deploy response; open Setup → Deployment Status for this deploy Id).'
      : st;
  }
  return 'Deploy failed (no status or messages in API response).';
}

/**
 * Human-readable explanation for a failed Metadata **deploy** (`checkDeployStatus` / poll result `response`).
 */
export function formatMetadataDeployFailure(response: unknown): string {
  if (!response || typeof response !== 'object') {
    return 'Deploy failed (empty response from the org).';
  }
  const r = response as Record<string, unknown>;
  const lines: string[] = [];

  const err = r.errorMessage;
  if (typeof err === 'string' && err.trim().length > 0) {
    lines.push(err.trim());
  }

  const details = r.details;
  if (details && typeof details === 'object' && !Array.isArray(details)) {
    const d = details as Record<string, unknown>;
    pushComponentFailureLines(d, lines);
    pushRunTestFailureLines(d, lines);
  }

  const nErr = r.numberComponentErrors;
  if (typeof nErr === 'number' && nErr > 0 && lines.length === 0) {
    lines.push(`${nErr} component error(s); details were not returned in the API response.`);
  }

  if (lines.length > 0) {
    return lines.join('; ');
  }

  return deployFailureFallback(r);
}

/**
 * Human-readable explanation for a failed Metadata **retrieve** poll `response`.
 */
export function formatMetadataRetrieveFailure(response: unknown): string {
  if (!response || typeof response !== 'object') {
    return 'Retrieve failed (empty response from the org).';
  }
  const r = response as Record<string, unknown>;
  const lines: string[] = [];

  const err = r.errorMessage;
  if (typeof err === 'string' && err.trim().length > 0) {
    lines.push(err.trim());
  }

  const details = r.details;
  if (details && typeof details === 'object' && !Array.isArray(details)) {
    pushComponentFailureLines(details as Record<string, unknown>, lines);
  }
  pushRetrieveMessages(r, lines);

  if (lines.length > 0) {
    return lines.join('; ');
  }

  const st = r.status;
  if (typeof st === 'string' && st.length > 0) {
    return st;
  }

  return 'Retrieve failed (no status or messages in API response).';
}
