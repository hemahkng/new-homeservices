import { Capacitor } from '@capacitor/core';

/** Opens the camera. On phones only the camera, never the gallery; a browser may still offer a file, so the API checks place and time. */
export async function takePhoto(front = false): Promise<Blob | null> {
  if (Capacitor.isNativePlatform()) {
    const { Camera, CameraDirection } = await import('@capacitor/camera');
    const r = await Camera.takePhoto({ quality: 85, cameraDirection: front ? CameraDirection.Front : CameraDirection.Rear }).catch(() => null);
    return r?.webPath ? (await fetch(r.webPath)).blob() : null;
  }
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.setAttribute('capture', front ? 'user' : 'environment');
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.oncancel = () => resolve(null);
    input.click();
  });
}

/** Shrinks to what a slow network can carry and, for job photos, prints time and place on the picture. */
export async function prepare(photo: Blob, stamp?: string): Promise<Blob> {
  const img = await createImageBitmap(photo);
  const scale = Math.min(1, 1600 / Math.max(img.width, img.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(img.width * scale);
  canvas.height = Math.round(img.height * scale);
  const g = canvas.getContext('2d')!;
  g.drawImage(img, 0, 0, canvas.width, canvas.height);
  if (stamp) {
    const size = Math.max(14, Math.round(canvas.width / 32));
    g.font = `600 ${size}px sans-serif`;
    g.fillStyle = 'rgb(0 0 0 / 0.65)';
    g.fillRect(0, canvas.height - size * 2, canvas.width, size * 2);
    g.fillStyle = '#fff';
    g.textBaseline = 'middle';
    g.fillText(stamp, size / 2, canvas.height - size, canvas.width - size);
  }
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('photo'))), 'image/jpeg', 0.82));
}
