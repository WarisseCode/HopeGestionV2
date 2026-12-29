// frontend/src/utils/logoEnPng.ts
// Convertit un logo en PNG réduit avant l'envoi : le serveur n'accepte que ce format (le générateur de PDF ne lit
// pas le WebP), et une photo de 5 Mo alourdirait chaque quittance.
const COTE_MAX = 600;

export async function logoEnPng(fichier: File): Promise<string> {
  const url = URL.createObjectURL(fichier);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const k = Math.min(1, COTE_MAX / Math.max(img.naturalWidth, img.naturalHeight));
    const toile = document.createElement('canvas');
    toile.width = Math.max(1, Math.round(img.naturalWidth * k));
    toile.height = Math.max(1, Math.round(img.naturalHeight * k));
    const ctx = toile.getContext('2d');
    if (!ctx) throw new Error('canvas');
    ctx.drawImage(img, 0, 0, toile.width, toile.height);
    return toile.toDataURL('image/png');
  } finally {
    URL.revokeObjectURL(url);
  }
}
