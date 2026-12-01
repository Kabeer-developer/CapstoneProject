export const MAX_SOURCE_IMAGE_BYTES = 20 * 1024 * 1024;

/**
 * Shrinks a photo in the browser before upload (keeps uploads small for Cloudinary's free plan and
 * under the server limit). The compression library is loaded only when needed. It runs on the main
 * thread: the library's web-worker mode loads code from a CDN, which the Content-Security-Policy
 * blocks. Every error thrown has a user-facing message.
 */
export async function prepareImageForUpload(file: File): Promise<File> {
  if (!file.type.startsWith('image/')) throw new Error('Choose an image file (JPEG, PNG or WebP).');
  if (file.size > MAX_SOURCE_IMAGE_BYTES) throw new Error('That photo is too large. Choose one under 20 MB.');
  let compressed: Blob;
  try {
    const { default: imageCompression } = await import('browser-image-compression');
    compressed = await imageCompression(file, {
      maxSizeMB: 1,
      maxWidthOrHeight: 1024,
      useWebWorker: false,
      fileType: 'image/jpeg',
      initialQuality: 0.85,
    });
  } catch {
    throw new Error('We could not read that photo. Try a different JPEG, PNG or WebP image.');
  }
  return new File([compressed], 'avatar.jpg', { type: 'image/jpeg' });
}
