import { useEffect } from 'react';
import { holdSecureScreen } from '../services/cardSecrets';

export function useSecureScreen() {
  useEffect(() => holdSecureScreen(), []);
}
