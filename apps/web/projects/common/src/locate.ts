import { Capacitor } from '@capacitor/core';

/** The phone's position and how many metres it may be wrong, or null when it is refused or not available. */
export async function locateNear(): Promise<{ lat: number; lng: number; accuracy: number } | null> {
  try {
    const { Geolocation } = await import('@capacitor/geolocation');
    if (Capacitor.isNativePlatform()) await Geolocation.requestPermissions();
    const p = await Geolocation.getCurrentPosition({ enableHighAccuracy: true, timeout: 12000 });
    return { lat: p.coords.latitude, lng: p.coords.longitude, accuracy: Math.round(p.coords.accuracy ?? 0) };
  } catch {
    return null;
  }
}

/** The phone's position, or null when it is refused or not available. */
export async function locate(): Promise<{ lat: number; lng: number } | null> {
  const p = await locateNear();
  return p && { lat: p.lat, lng: p.lng };
}
