export function publishedPrograms(cfg) {
  return (cfg.programs || []).filter(p => p.source && (p.source === cfg.prices.url || p.source === cfg.contacts.orgUrl) &&
    cfg.prices.groups.some(g => g.title === p.group && g.items.some(it => it.name === p.ref)));
}
