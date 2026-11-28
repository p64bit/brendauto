// Only roots are billed. Included work is derived, never stored as a second choice.
export function createSelection(items, programs, zones, presets, exclusiveSets=[], combinations=[]) {
  const children = new Map(), alternatives = new Map(), roots = new Set();
  const zoneKeys = new Map(zones.map(z => [z.id, z.ref || 'zone:' + z.id]));
  const presetParts = new Map(presets.map(p => [p.ref, new Set(
    (p.zones === 'all' ? [...zoneKeys.keys()] : p.zones).map(id => zoneKeys.get(id))
  )]));
  const addParts = (parent, refs) => children.set(parent, [...new Set([...(children.get(parent) || []), ...refs])]);
  for (const it of items) if (it.includedRefs?.length) addParts(it.name, it.includedRefs);
  for (const p of programs) {
    addParts(p.ref, p.includedRefs || []);
    alternatives.set(p.ref, p.alternativeRefs || []);
  }
  for (const [ref, parts] of presetParts) {
    addParts(ref, parts);
    for (const [sub, subparts] of presetParts) {
      if (subparts.size < parts.size && [...subparts].every(k => parts.has(k))) addParts(ref, [sub]);
    }
  }
  const descendants = ref => {
    const result = new Set(), pending = [...(children.get(ref) || [])];
    while (pending.length) {
      const k = pending.pop(); if (k === ref || result.has(k)) continue;
      result.add(k); pending.push(...(children.get(k) || []));
    }
    return result;
  };
  const covers = new Map([...children.keys()].map(k => [k, descendants(k)]));
  const snapshot = () => {
    const included = new Map(), checked = new Set(roots);
    for (const root of roots) for (const k of covers.get(root) || []) {
      included.set(k, root); checked.add(k);
    }
    return { included, checked, billed: [...roots] };
  };
  function addRoot(ref) {
    for (const part of covers.get(ref) || []) roots.delete(part);
    roots.add(ref);
  }
  function addChoice(ref) {
    for (const group of exclusiveSets) if (group.includes(ref)) {
      for (const other of group) if (other!==ref) roots.delete(other);
    }
    addRoot(ref);
  }
  function clearAll() { roots.clear(); }
  function set(ref, on) {
    if (!ref || snapshot().included.has(ref)) return;
    if (!on) { roots.delete(ref); return; }
    const targetPack = combinations.find(p=>p.ref===ref);
    const activePack = combinations.find(p=>roots.has(p.ref));
    if (targetPack) {
      const interiorAlternatives=exclusiveSets.find(g=>g.includes(targetPack.parts[1]))||[];
      interiorAlternatives.forEach(k=>roots.delete(k));
    } else if (activePack) {
      const [body,interior]=activePack.parts;
      const bodyAlternatives=exclusiveSets.find(g=>g.includes(body))||[];
      const interiorAlternatives=exclusiveSets.find(g=>g.includes(interior))||[];
      if (bodyAlternatives.includes(ref)) {
        roots.delete(activePack.ref); addChoice(interior);
      } else if (interiorAlternatives.includes(ref)) {
        roots.delete(activePack.ref); addChoice(body);
      }
    }
    for (const [pack, excluded] of alternatives) {
      if (pack === ref) excluded.forEach(k => roots.delete(k));
      else if (roots.has(pack) && excluded.includes(ref)) {
        roots.delete(pack);
        (children.get(pack) || []).forEach(addRoot);
      }
    }
    addChoice(ref);
    for (const {ref:pack,parts} of combinations) if (parts.every(k=>roots.has(k))) addChoice(pack);
    // Preserve the published set price when the same wrap zones were picked individually.
    if ([...zoneKeys.values()].includes(ref) || presetParts.has(ref)) {
      const { checked } = snapshot();
      for (const [preset, parts] of [...presetParts].sort((a,b) => b[1].size - a[1].size)) {
        if (!checked.has(preset) && parts.size && [...parts].every(k => checked.has(k)) && !snapshot().included.has(preset)) addRoot(preset);
      }
    }
  }
  const clearZones = () => { for (const k of [...zoneKeys.values(), ...presetParts.keys()]) roots.delete(k); };
  return { snapshot, set, clearAll, clearZones, zoneKey: id => zoneKeys.get(id) };
}
