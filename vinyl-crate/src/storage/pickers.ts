import * as ImagePicker from 'expo-image-picker';
import { Alert } from 'react-native';

import type { PickedImage } from '../types';

function toPicked(asset: ImagePicker.ImagePickerAsset): PickedImage {
  return { uri: asset.uri, width: asset.width, height: asset.height };
}

async function fromCamera(): Promise<PickedImage | null> {
  const permission = await ImagePicker.requestCameraPermissionsAsync();
  if (!permission.granted) {
    Alert.alert('Camera access needed', 'Allow camera access in Settings to photograph covers.');
    return null;
  }
  const result = await ImagePicker.launchCameraAsync({
    mediaTypes: ['images'],
    allowsEditing: true,
    aspect: [1, 1],
    quality: 1,
  });
  return result.canceled || !result.assets?.length ? null : toPicked(result.assets[0]);
}

async function fromLibrary(): Promise<PickedImage | null> {
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    allowsEditing: true,
    aspect: [1, 1],
    quality: 1,
  });
  return result.canceled || !result.assets?.length ? null : toPicked(result.assets[0]);
}

/** Asks "Take photo / Choose from library" and returns one square-cropped cover image. */
export function pickCoverImage(): Promise<PickedImage | null> {
  return new Promise((resolve) => {
    const run = (picker: () => Promise<PickedImage | null>) => {
      picker()
        .then(resolve)
        .catch((error: unknown) => {
          Alert.alert('Could not open picker', error instanceof Error ? error.message : String(error));
          resolve(null);
        });
    };
    Alert.alert(
      'Front cover',
      undefined,
      [
        { text: 'Take photo', onPress: () => run(fromCamera) },
        { text: 'Choose from library', onPress: () => run(fromLibrary) },
        { text: 'Cancel', style: 'cancel', onPress: () => resolve(null) },
      ],
      { cancelable: true, onDismiss: () => resolve(null) },
    );
  });
}

/**
 * Multi-select picker for "More" photos. `limit` is `10 - existingCount`.
 * Never opens with a limit of 0: expo-image-picker treats 0 as "no limit".
 * The result is also trimmed, because some Android pickers ignore selectionLimit.
 */
export async function pickMorePhotos(limit: number): Promise<PickedImage[]> {
  if (limit <= 0) return [];
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    allowsMultipleSelection: true,
    selectionLimit: limit,
    orderedSelection: true,
    quality: 1,
  });
  if (result.canceled || !result.assets?.length) return [];
  const picked = result.assets.slice(0, limit).map(toPicked);
  if (result.assets.length > limit) {
    Alert.alert('Photo limit', `Only the first ${limit} photo${limit === 1 ? '' : 's'} were added.`);
  }
  return picked;
}
