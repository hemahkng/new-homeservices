import * as L from 'leaflet';

const meta = (name: string) => document.querySelector<HTMLMetaElement>(`meta[name=${name}]`)?.content ?? '';
const OSM = '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>';
type Drawn = { maplibreGL: (o: object) => L.Layer & { getMaplibreMap(): { on(e: string, fn: () => void): void; isStyleLoaded(): boolean | void } } };
let drawer: Promise<Drawn> | undefined;

function script(src: string): Promise<void> {
  return new Promise((ok, no) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = () => ok();
    s.onerror = () => (s.remove(), no(new Error(src)));
    document.head.append(s);
  });
}

/** The map drawer is big, so it is fetched only when a map is first opened. */
function load(): Promise<Drawn> {
  return (drawer ??= (async () => {
    const w = window as unknown as { L?: unknown; maplibregl?: unknown; MaplibreGLLeaflet?: Drawn };
    w.L = { ...L };
    const css = document.createElement('link');
    css.rel = 'stylesheet';
    css.href = 'map/maplibre-gl.css';
    document.head.append(css);
    await script('map/maplibre-gl.js');
    await script('map/leaflet-maplibre-gl.js');
    if (!w.maplibregl || !w.MaplibreGLLeaflet) throw new Error('map');
    return w.MaplibreGLLeaflet;
  })().catch((e) => {
    drawer = undefined;
    throw e;
  }));
}

/** Streets under every map: sharp at any zoom, names in Tamil and English. Falls back to picture tiles on old phones. */
export function baseMap(map: L.Map): void {
  let gone = false;
  map.on('unload', () => (gone = true));
  map.attributionControl.setPrefix('');
  let plain = false;
  const pictures = () => {
    if (gone || plain) return;
    plain = true;
    L.tileLayer(meta('map-tiles'), { maxZoom: 19, attribution: OSM }).addTo(map);
  };
  const style = meta('map-style');
  if (!style || !document.createElement('canvas').getContext('webgl2')) return pictures();
  void load()
    .then((d) => {
      if (gone) return;
      const layer = d.maplibreGL({ style, attributionControl: false }).addTo(map) as ReturnType<Drawn['maplibreGL']>;
      const credit = `<a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a> © <a href="https://www.openmaptiles.org/" target="_blank" rel="noopener">OpenMapTiles</a> ${OSM}`;
      map.attributionControl.addAttribution(credit);
      let ready = false;
      layer.getMaplibreMap().on('style.load', () => (ready = true));
      const stop = () => {
        if (ready || gone || plain) return;
        layer.remove();
        map.attributionControl.removeAttribution(credit);
        pictures();
      };
      layer.getMaplibreMap().on('error', stop); // only while nothing can be drawn yet; later a missing tile is just a gap
      setTimeout(stop, 9000);
    })
    .catch(pictures);
}

/** Round mark for a person, drop with its tip on the exact spot for a house. */
export function mark(kind: 'home' | 'bike' | 'pin'): L.DivIcon {
  const glyph = {
    home: 'M220-180h150v-250h220v250h150v-390L480-765 220-570v390Zm-60 60v-480l320-240 320 240v480H530v-250H430v250H160Zm320-353Z',
    pin: 'M220-180h150v-250h220v250h150v-390L480-765 220-570v390Zm-60 60v-480l320-240 320 240v480H530v-250H430v250H160Zm320-353Z',
    bike: 'M157-200q-65 0-111-45.5T0-357q0-66 45.5-111.5T156-514l-47-36H0v-50h181l99 60 159-60h140l-78-100h-89v-60h119l86 111 129-64v104h-98l85 110q17-7 34-10.5t35-3.5q66 0 112 45.5T960-356q0 66-46 111t-112 45q-65 0-110.5-45.5T646-356q0-30 10-57t30-49l-35-45-146 223H395l-81-73q0 66-45.5 111.5T157-200Zm0-60q41 0 69-28.5t28-68.5q0-40-28-68.5T157-454q-40 0-68.5 28T60-357q0 41 28.5 69t68.5 28Zm294-280-173 65 173-65h150-150Zm351 280q41 0 69.5-28t28.5-68q0-41-28.5-69.5T802-454q-40 0-68 28.5T706-356q0 40 28 68t68 28Zm-329-84 128-196H451l-173 65 139 131h56Z',
  }[kind];
  const svg = (size: number) => `<svg viewBox="0 -960 960 960" width="${size}" height="${size}" fill="currentColor"><path d="${glyph}"/></svg>`;
  return kind === 'bike'
    ? L.divIcon({ className: 'hs-mark bike', html: svg(22), iconSize: [40, 40], iconAnchor: [20, 20] })
    : L.divIcon({ className: 'hs-drop', html: `<span>${svg(20)}</span>`, iconSize: [38, 48], iconAnchor: [19, 48] });
}
