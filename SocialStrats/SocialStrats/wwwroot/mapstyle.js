/** A pale, quiet street map, so that prices stand out. Uses OpenFreeMap's free vector tiles, with place names in the app's language. */
function mapStyle(lang) {
  const name = ['coalesce', ['get', 'name:' + lang], ['get', 'name:latin'], ['get', 'name']];
  const water = '#cfe0f3', halo = { 'text-halo-color': '#ffffff', 'text-halo-width': 1.4 };
  const is = (...classes) => ['in', ['get', 'class'], ['literal', classes]];
  const zoom = (...stops) => ['interpolate', ['exponential', 1.4], ['zoom'], ...stops];
  const fill = (id, layer, color, filter, minzoom = 0) => ({ id, type: 'fill', source: 'map', 'source-layer': layer, minzoom, ...(filter && { filter }), paint: { 'fill-color': color, 'fill-antialias': false } });
  const line = (id, layer, filter, paint, minzoom = 0) => ({ id, type: 'line', source: 'map', 'source-layer': layer, minzoom, filter, layout: { 'line-join': 'round', 'line-cap': 'round' }, paint });
  const label = (id, layer, filter, size, color, font = 'Regular', minzoom = 0, extra = {}) => ({
    id, type: 'symbol', source: 'map', 'source-layer': layer, minzoom, filter,
    layout: { 'text-field': name, 'text-font': ['Noto Sans ' + font], 'text-size': size, 'text-max-width': 8, 'text-padding': 4, ...extra },
    paint: { 'text-color': color, ...halo },
  });
  const byRank = { 'symbol-sort-key': ['coalesce', ['get', 'rank'], 99] };
  return {
    version: 8,
    glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
    sources: { map: { type: 'vector', url: 'https://tiles.openfreemap.org/planet' } },
    layers: [
      { id: 'land', type: 'background', paint: { 'background-color': ['interpolate', ['linear'], ['zoom'], 4, '#f7f7f4', 7, '#f8f7f5'] } },
      fill('sand', 'landcover', '#f5f0e4', is('sand')),
      fill('grass', 'landcover', '#eaf2e8', is('grass', 'farmland', 'wetland')),
      fill('wood', 'landcover', '#dcebdd', is('wood')),
      fill('ice', 'landcover', '#ffffff', is('ice')),
      fill('town', 'landuse', '#efedf0', is('residential', 'suburb', 'neighbourhood', 'commercial', 'industrial', 'retail'), 6),
      fill('park', 'park', '#dfeddf', null, 6),
      fill('water', 'water', water),
      line('river', 'waterway', is('river'), { 'line-color': water, 'line-width': zoom(5, 0.6, 12, 3) }, 5),
      line('road', 'transportation', is('secondary', 'tertiary'), { 'line-color': '#ffffff', 'line-width': zoom(9, 0.8, 13, 5) }, 9),
      line('mainRoadEdge', 'transportation', is('primary', 'trunk'), { 'line-color': '#e0dee9', 'line-width': zoom(6, 0.8, 13, 9) }, 6),
      line('mainRoad', 'transportation', is('primary', 'trunk'), { 'line-color': '#ffffff', 'line-width': zoom(8, 0.2, 13, 7) }, 8),
      line('motorway', 'transportation', is('motorway'), { 'line-color': '#cfcbe0', 'line-width': zoom(5, 0.6, 8, 1.8, 13, 8) }, 5),
      line('runway', 'aeroway', is('runway', 'taxiway'), { 'line-color': '#c3cbe0', 'line-width': zoom(10, 1, 13, 7) }, 10),
      line('region', 'boundary', ['all', ['==', ['get', 'admin_level'], 4], ['!=', ['get', 'maritime'], 1]], { 'line-color': '#cfcddd', 'line-width': 0.8, 'line-dasharray': [3, 2] }, 6),
      line('border', 'boundary', ['all', ['==', ['get', 'admin_level'], 2], ['!=', ['get', 'maritime'], 1]], { 'line-color': '#a9a6c0', 'line-width': zoom(3, 0.7, 8, 1.8) }),
      label('sea', 'water_name', is('ocean', 'sea'), zoom(3, 11, 8, 16), '#5c7ba3', 'Italic'),
      label('village', 'place', is('town', 'village'), zoom(8, 11, 13, 15), '#77748f', 'Regular', 8, byRank),
      label('city', 'place', is('city'), zoom(4, 11, 10, 19), '#5a5775', 'Regular', 4, byRank),
      label('country', 'place', is('country'), zoom(3, 11, 7, 18), '#6b6888', 'Bold', 0, byRank),
    ],
  };
}
