/** Proof files are copied into the document directory: the OS may empty the cache. */
import * as Crypto from 'expo-crypto';
import { Directory, File, Paths } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';

const MAX_WIDTH = 1280;

function proofFile(extension: 'jpg' | 'png') {
  const directory = new Directory(Paths.document, 'proof');
  directory.create({ idempotent: true, intermediates: true });
  return new File(directory, `${Crypto.randomUUID()}.${extension}`);
}

/** Returns the saved file's URI, or null if the camera was closed or refused. */
export async function takePhoto(): Promise<string | null> {
  const permission = await ImagePicker.requestCameraPermissionsAsync();
  if (!permission.granted) throw new Error('Camera permission is needed to take a photo.');

  const shot = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 1 });
  const asset = shot.canceled ? undefined : shot.assets[0];
  if (!asset) return null;

  const context = ImageManipulator.manipulate(asset.uri);
  if (asset.width > MAX_WIDTH) context.resize({ width: MAX_WIDTH });
  const image = await context.renderAsync();
  const small = await image.saveAsync({ compress: 0.7, format: SaveFormat.JPEG });

  const target = proofFile('jpg');
  await new File(small.uri).copy(target);
  return target.uri;
}

export function saveSignature(dataUrl: string): string {
  const target = proofFile('png');
  target.create();
  target.write(dataUrl.replace(/^data:image\/png;base64,/, ''), { encoding: 'base64' });
  return target.uri;
}
