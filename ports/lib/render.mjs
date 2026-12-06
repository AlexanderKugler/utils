// Terminal output of ports: the table of servers and the lines of a stop run.
//
//   URL                     PROJECT     WHERE                 RUNNING   STARTED BY
//   http://localhost:4561   lern-maus   apps/web              13 days   ! orphaned   ng serve
//   http://localhost:5611   mini-öpnv   main checkout         20 days   Terminal     vite
//
//   2 dev servers · 1 orphaned
//   Stop:  ports stop 4561  ·  ports stop lern-maus  ·  ports stop --orphaned
//
// The URL is a terminal hyperlink (OSC 8) as well as plain text, so it can be clicked in
// VS Code, iTerm and most other terminals.

export function palette({ color, links }) {
  const paint = (code) => (text) => (color ? `\x1b[${code}m${text}\x1b[0m` : text);
  return {
    bold: paint('1'),
    dim: paint('2'),
    red: paint('31'),
    green: paint('32'),
    yellow: paint('33'),
    cyan: paint('36'),
    link: (url, text = url) => (links ? `\x1b]8;;${url}\x1b\\${text}\x1b]8;;\x1b\\` : text),
  };
}

const visible = (text) => text.replace(/\x1b\[[0-9;]*m|\x1b\]8;;[^\x1b]*\x1b\\/g, '');
// NFC: folder names from macOS can store "ö" as "o" plus a combining mark, which is one column.
const width = (text) => [...visible(text).normalize('NFC')].length;
const pad = (text, size) => text + ' '.repeat(Math.max(0, size - width(text)));

/** "45 s", "12 min", "3 h", "1 day", "13 days". */
export function age(started, now = Date.now()) {
  if (!started) return '?';
  const seconds = Math.max(0, Math.round((now - started.getTime()) / 1000));
  if (seconds < 60) return `${seconds} s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} h`;
  const days = Math.floor(seconds / 86400);
  return `${days} ${days === 1 ? 'day' : 'days'}`;
}

/** The address to open: localhost unless the server only listens on another interface. */
export function urlOf(server) {
  const local = ['*', '127.0.0.1', '[::1]', '[::]', '0.0.0.0', 'localhost'].includes(server.address);
  const host = local ? 'localhost' : server.address;
  return `http://${host}:${server.port}`;
}

const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

/** The table of servers, or a short line when there are none. */
export function renderList(servers, { root, all, now = Date.now(), p }) {
  if (servers.length === 0) {
    const where = all ? '' : ` in ${root}`;
    return `\n  ${p.green('✔')} No dev servers running${where}.\n\n`;
  }
  const rows = servers.map((server) => ({
    url: urlOf(server),
    project: server.project ?? p.dim('–'),
    where: server.where,
    running: age(server.started, now),
    starter: server.orphaned ? p.yellow('! orphaned') : server.starter ?? p.dim('–'),
    name: server.name,
  }));
  const column = (key, title) => Math.max(title.length, ...rows.map((row) => width(row[key])));
  const w = {
    url: column('url', 'URL'),
    project: column('project', 'PROJECT'),
    where: column('where', 'WHERE'),
    running: column('running', 'RUNNING'),
    starter: column('starter', 'STARTED BY'),
  };
  const line = (cells) => `  ${cells.join('   ')}`.trimEnd();

  const out = ['', p.dim(line([pad('URL', w.url), pad('PROJECT', w.project), pad('WHERE', w.where), pad('RUNNING', w.running), pad('STARTED BY', w.starter), 'WHAT']))];
  for (const row of rows) {
    out.push(
      line([
        p.link(row.url, pad(p.cyan(row.url), w.url)),
        pad(row.project, w.project),
        pad(p.dim(row.where), w.where),
        pad(row.running, w.running),
        pad(row.starter, w.starter),
        row.name,
      ]),
    );
  }

  const orphaned = servers.filter((s) => s.orphaned).length;
  const first = servers[0];
  const examples = [`ports stop ${first.port}`];
  if (first.project) examples.push(`ports stop ${first.project}`);
  if (orphaned) examples.push('ports stop --orphaned');
  out.push(
    '',
    `  ${plural(servers.length, all ? 'server' : 'dev server')}${orphaned ? ` · ${p.yellow(`${orphaned} orphaned`)}` : ''}`,
    p.dim(`  Stop:  ${examples.join('  ·  ')}`),
    '',
  );
  return `${out.join('\n')}\n`;
}

/** "    5611  mini-öpnv   vite" lines for the confirmation question; several ports joined. */
export function renderTargets(servers, p) {
  const portsOf = (s) => (s.ports ?? [s.port]).join(', ');
  const portWidth = Math.max(...servers.map((s) => portsOf(s).length));
  const projectWidth = Math.max(...servers.map((s) => width(s.project ?? '–')));
  return servers
    .map((s) => `    ${portsOf(s).padStart(portWidth)}  ${pad(s.project ?? p.dim('–'), projectWidth)}  ${p.dim(s.name)}`)
    .join('\n');
}
