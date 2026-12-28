/** Great-circle distance in metres. */
export function distanceMeters(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Ray-casting point-in-polygon. Ring is [[lng, lat], …]. Replaced by PostGIS ST_Contains in production. */
export function pointInPolygon(lng: number, lat: number, ring: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    const crosses = yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi;
    if (crosses) inside = !inside;
  }
  return inside;
}

/** Local (Asia/Kolkata) weekday and minutes-from-midnight for a UTC instant. */
export function istParts(d: Date): { weekday: number; minutes: number; ymd: string } {
  const ist = new Date(d.getTime() + 330 * 60000);
  return {
    weekday: ist.getUTCDay(),
    minutes: ist.getUTCHours() * 60 + ist.getUTCMinutes(),
    ymd: ist.toISOString().slice(0, 10),
  };
}

/** UTC instant for a local IST date (YYYY-MM-DD) and hour. */
export function istToUtc(ymd: string, hour: number, minute = 0): Date {
  return new Date(Date.parse(`${ymd}T00:00:00Z`) + (hour * 60 + minute - 330) * 60000);
}
