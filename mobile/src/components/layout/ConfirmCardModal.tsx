import { Text, View } from 'react-native';
import { CenteredCardModal } from './CenteredCardModal';
import { PrimaryButton } from '../PrimaryButton';
import { useCenteredCardModalStyles } from '../../hooks/useCenteredCardModalStyles';

interface ConfirmCardModalProps {
  visible: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  dismissLabel?: string;
  onClose: () => void;
  /** When set, the confirm button calls this instead of `onClose`. */
  onConfirm?: () => void;
}

/** Themed in-app confirm / notice. Use instead of React Native `Alert.alert`. */
export function ConfirmCardModal({
  visible,
  title,
  message,
  confirmLabel = 'OK',
  dismissLabel = 'Dismiss',
  onClose,
  onConfirm,
}: ConfirmCardModalProps) {
  const shared = useCenteredCardModalStyles();

  return (
    <CenteredCardModal visible={visible} onClose={onClose} dismissLabel={dismissLabel}>
      <View style={shared.headerText}>
        <Text style={shared.title}>{title}</Text>
      </View>
      <Text style={shared.hint}>{message}</Text>
      <PrimaryButton
        label={confirmLabel}
        onPress={onConfirm ?? onClose}
        accessibilityLabel={confirmLabel}
      />
    </CenteredCardModal>
  );
}
