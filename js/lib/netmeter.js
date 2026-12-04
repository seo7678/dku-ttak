// Count resource requests that went to origins other than `origin`. Pure: takes performance entries.
export function countExternal(entries, origin) {
  const hosts = new Set();
  let external = 0;
  for (const e of entries || []) {
    let u;
    try { u = new URL(e.name); } catch { continue; }
    if (!/^https?:$/.test(u.protocol) || u.origin === origin) continue;
    external++;
    hosts.add(u.host);
  }
  return { external, hosts: [...hosts].sort() };
}
