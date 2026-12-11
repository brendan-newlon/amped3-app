// Saved connections: reads the same simple YAML connection file the Query Workbench uses, so one
// file serves both. Either a single `connection:` block or a keyed `connections:` map of named
// endpoints; basic (user + password) and jwt (token) sign-in are understood.
//
//   defaults: { username, password }          used by basic-auth profiles that leave them out
//   connections:
//     demo-basic: { endpoint, auth_mode: basic, username, password }
//     demo-jwt:   { endpoint, auth_mode: jwt, jwt }

function stripInlineComment(line) {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle) inDouble = !inDouble;
    else if (ch === '#' && !inSingle && !inDouble && (i === 0 || /\s/.test(line[i - 1]))) return line.slice(0, i).trimEnd();
  }
  return line;
}

function scalar(value) {
  const trimmed = String(value ?? '').trim();
  if (!trimmed) return '';
  const quoted = trimmed.match(/^(['"])([\s\S]*)\1$/);
  const inner = quoted ? quoted[2] : trimmed;
  if (!quoted && /^(true|false)$/i.test(inner)) return /^true$/i.test(inner);
  if (!quoted && /^-?\d+(\.\d+)?$/.test(inner)) return Number(inner);
  return inner;
}

// Indented `key: value` lines only (what connection files use): nested maps, no lists.
export function parseSimpleYaml(text) {
  const root = {};
  const stack = [{ indent: -1, value: root }];
  String(text).split(/\r?\n/).forEach((raw, i) => {
    const cleaned = stripInlineComment(raw);
    if (!cleaned.trim() || cleaned.trim().startsWith('#')) return;
    const indent = (cleaned.match(/^\s*/) || [''])[0].length;
    const line = cleaned.trim();
    const m = line.match(/^([^:]+):(.*)$/);
    if (!m) throw new Error(`Line ${i + 1} should look like "key: value", but reads "${line.slice(0, 60)}".`);
    while (stack.length && indent <= stack[stack.length - 1].indent) stack.pop();
    const parent = stack[stack.length - 1].value;
    const key = m[1].trim();
    const value = m[2].trim();
    if (!value) { parent[key] = {}; stack.push({ indent, value: parent[key] }); } else parent[key] = scalar(value);
  });
  return root;
}

const cleanUrl = (u) => String(u || '').trim().replace(/\/+$/, '');
const pick = (o, ...keys) => { for (const k of keys) if (o[k] != null && o[k] !== '') return o[k]; return ''; };

// A sample connection file showing both ways of signing in.
export const CONNECTION_TEMPLATE_NAME = 'amped-connections-template.yaml';
export const CONNECTION_TEMPLATE = `# Saved connections for Amped.
# Choose "Import connection file" in the Connection window to load this file.
# The Stardog Query Workbench reads the same format.
# This file holds passwords and tokens, so keep it somewhere private.
# Keep the connections you need and delete the rest. Every connection needs an endpoint.

# Used by any user name and password connection below that leaves its own out.
defaults:
  username: your-user-name
  password: your-password

connections:

  # Sign in with a user name and password.
  my-server-basic:
    endpoint: https://your-server.example.com:5820
    auth_mode: basic
    username: your-user-name
    password: your-password

  # Sign in with a token (JWT).
  # Tokens are often reissued every few minutes or hours. A token saved in a file is likely to have
  # expired by the time you use it, so it is usually better to leave the "jwt" line out
  # and paste a fresh token into the Connection window each time.
  my-server-jwt:
    endpoint: https://your-server.example.com:5820
    auth_mode: jwt
    jwt: paste-a-token-here
`;

// → [{ name, endpoint, authMode: 'basic'|'jwt', user, password, token }]
export function connectionProfiles(config) {
  const defaults = config.defaults || {};
  const one = (name, raw) => {
    if (!raw || typeof raw !== 'object') return null;
    const endpoint = cleanUrl(pick(raw, 'endpoint', 'base_url', 'baseUrl'));
    if (!endpoint) return null;
    const mode = String(pick(raw, 'auth_mode', 'authMode') || 'basic').toLowerCase();
    const authMode = mode === 'jwt' ? 'jwt' : 'basic';
    return {
      name,
      endpoint,
      authMode,
      user: authMode === 'basic' ? String(pick(raw, 'username') || defaults.username || '') : '',
      password: authMode === 'basic' ? String(pick(raw, 'password') || defaults.password || '') : '',
      token: authMode === 'jwt' ? String(pick(raw, 'jwt', 'token') || '').trim() : '',
    };
  };
  const map = config.connections || config.connection_profiles || config.connectionProfiles;
  if (map && typeof map === 'object') {
    return Object.entries(map).map(([name, raw]) => one(String(name).trim(), raw)).filter(Boolean);
  }
  const single = one('connection', config.connection || config);
  return single ? [single] : [];
}
