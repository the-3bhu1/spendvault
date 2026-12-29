import { useState, useRef, useEffect, useLayoutEffect } from 'react';
import { format } from 'date-fns';
import { useFinance } from '../FinanceContext';
import { Trash2, Tags, Database, Briefcase, Moon, Download, Info, HelpCircle, Sun, AlertTriangle, Mail, User as UserIcon, Camera, Check, Fingerprint, ZoomIn, Move, X as CloseIcon, Eye, Upload, Clipboard, Plus, GripVertical, RotateCcw, Share2, ChevronDown, Sparkles, ShieldAlert, Hash, Bot, BotOff, Cuboid, Image as ImageIcon, MessageSquare, Pencil, ArrowUpDown, Ticket } from 'lucide-react';
import ProfileAvatar from './ProfileAvatar';
import ConfirmDialog from './ConfirmDialog';
import TransparentLogo from './TransparentLogo';
import { NativeBiometric } from '@capgo/capacitor-native-biometric';
import { Capacitor } from '@capacitor/core';
import { Filesystem, Directory, Encoding } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import SmsReader from '../services/SmsService';
import {
  getCommodityVendor, setCommodityVendor, POPULAR_COMMODITY_VENDORS,
  setGeminiKey, clearGeminiKey, hasGeminiKey,
} from '../services/GeminiConfig';
import { getGeminiUsageToday, testGeminiKey } from '../services/GeminiService';
import type { GeminiUsageToday } from '../services/GeminiUsage';
import { invalidateCommodityCache } from '../services/MarketDataService';
import { minifyPayload, expandPayload } from '../services/backupCodec';
import { hashPin, sha256Hex, verifyPin } from '../services/pinHash';
import { clearPinFailures, formatLockWait, pinLockRemainingMs, recordPinFailure } from '../services/pinLockout';
import { decryptBackupCode, decryptBackupFile, describeDecryptError, encryptBackupCode, encryptBackupFile, isEncryptedBackupCode, isEncryptedBackupFile } from '../services/backupCrypto';
import { LOCK_DROPPED_MESSAGE, MAX_BACKUP_BYTES, prepareRestore, validateBackup } from '../services/backupRestore';
import { encryptBackupRequest, unlockBackupRequest, usePassphrasePrompt } from '../hooks/usePassphrasePrompt';
import { stripCardSecrets } from '../services/cardSecrets';
import { hasGiftCardGeminiConsent, setGiftCardGeminiConsent, clearGiftCardGeminiConsent } from '../services/GiftCardScanService';
import { APP_VERSION, PRIVACY_POLICY_URL, SUPPORT_EMAIL } from '../utils';
import { getUpdateSupport, requestUpdateCheck } from '../services/AppUpdateService';
import { BUILT_IN_ACCOUNT_TYPES, isGiftCardTypeAlias, isOffsetTypeAlias } from '../types';

const GridButton = ({ icon: Icon, label, onClick }: { icon: React.ElementType, label: string, onClick?: () => void }) => (
  <div className="card flex-col align-center justify-center" style={{ padding: '1.25rem 0.5rem', gap: '0.75rem', cursor: 'pointer', height: '100%' }} onClick={onClick}>
    <div style={{ background: 'var(--bg-hover)', padding: '0.6rem', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
      <Icon size={24} className="text-primary" />
    </div>
    <span className="text-mono text-center font-bold" style={{ fontSize: '10px', textTransform: 'uppercase', letterSpacing: '1px', color: 'var(--text-secondary)' }}>{label}</span>
  </div>
);

const GridToggleButton = ({ icon: Icon, label, active, onClick }: { icon: React.ElementType, label: string, active: boolean, onClick: () => void }) => (
  <div
    className="card flex-col align-center justify-center"
    style={{
      padding: '1.25rem 0.5rem',
      gap: '0.75rem',
      cursor: 'pointer',
      height: '100%',
      background: active ? 'rgba(16, 185, 129, 0.08)' : 'var(--bg-card)',
      borderColor: active ? 'var(--success)' : 'var(--border-color)',
      transition: 'all 0.3s cubic-bezier(0.4, 0, 0.2, 1)',
      transform: active ? 'translate(-2px, -2px)' : 'none',
      boxShadow: active ? '4px 4px 0 rgba(0, 255, 204, 0.2)' : 'var(--shadow)'
    }}
    onClick={onClick}
  >
    <div style={{
      background: active ? 'var(--success)' : 'var(--bg-hover)',
      padding: '0.6rem',
      borderRadius: '8px',
      border: '1px solid',
      borderColor: active ? 'var(--success)' : 'var(--border-color)',
      color: active ? '#000' : 'var(--primary-color)',
      transition: 'all 0.3s ease'
    }}>
      <Icon size={24} />
    </div>
    <div className="flex-col align-center gap-1">
      <span className="text-mono text-center font-bold" style={{ fontSize: '10px', textTransform: 'uppercase', letterSpacing: '1px', color: active ? 'var(--success)' : 'var(--text-secondary)' }}>{label}</span>
      <span className="text-mono font-bold" style={{ fontSize: '8px', color: active ? 'var(--success)' : 'var(--text-muted)', textTransform: 'uppercase' }}>{active ? 'Enabled' : 'Disabled'}</span>
    </div>
  </div>
);

const SectionHeader = ({ title, first }: { title: string, first?: boolean }) => (
  <h3 className="text-mono" style={{ fontSize: '0.75rem', letterSpacing: '2px', color: 'var(--text-muted)', textTransform: 'uppercase', marginBottom: '1rem', marginTop: first ? '0' : '2.5rem' }}>
    {title}
  </h3>
);

const SettingsCardHeader = ({ icon: Icon, title, level = 'h4', danger = false, size = 18, marginBottom }: {
  icon: React.ElementType,
  title: string,
  level?: 'h3' | 'h4',
  danger?: boolean,
  size?: number,
  marginBottom?: string
}) => {
  const Heading = level;

  return (
    <div
      className={`flex align-center ${danger ? 'text-danger' : ''}`}
      style={{
        gap: '0.75rem',
        borderBottom: '1px solid var(--border-color)',
        paddingBottom: level === 'h3' ? '1rem' : '0.75rem',
        marginBottom
      }}
    >
      <Icon size={size} className={danger ? undefined : 'text-accent'} style={{ flexShrink: 0 }} />
      <Heading style={{ margin: 0, color: danger ? '#ef4444' : undefined, textTransform: danger ? 'lowercase' : undefined }}>
        {title}
      </Heading>
    </div>
  );
};

const backupActionIconStyle = {
  flexShrink: 0,
  transform: 'translateX(-2px)'
};

import { SubviewWrapper } from './SubviewWrapper.tsx';
import { useBackClose } from '../hooks/useBackClose';
import { hasLogoDevToken, setLogoDevToken, getCardCoBrandDomain, LOGOS_UPDATED_EVENT } from '../services/LogoService';
import { setLogoDevSecret, hasLogoDevSecret, brandAssetTargets, ensureBrandAssetsFor, getCachedBrandmark, getCachedBrandLogo, getLastBrandmarkStatus, type BrandmarkStatus } from '../services/BrandmarkService';

export default function Settings() {
  const { data, updateCategories, updateCustomAccountTypes, updateTags, updateEventTags, updateTransaction, clearAllData, updateUser, setAuthenticated, setTheme } = useFinance();
  const [newCat, setNewCat] = useState('');
  const [newAccountType, setNewAccountType] = useState('');
  const [newTagEntry, setNewTagEntry] = useState('');
  const [tagHint, setTagHint] = useState('');
  const [editingTag, setEditingTag] = useState<string | null>(null);
  const [editTagValue, setEditTagValue] = useState('');
  const [activeView, setActiveView] = useState<'main' | 'categories' | 'accountTypes' | 'tags' | 'theme' | 'export' | 'import' | 'clear' | 'help' | 'about' | 'profile' | 'oem' | 'aiFeatures' | 'commodity' | 'logos'>('main');
  // Settings → About's "Check for updates" shows only on a build that can update itself (a
  // sideloaded release APK; see AppUpdateService.ts).
  const [canSelfUpdate, setCanSelfUpdate] = useState(false);
  useEffect(() => { void getUpdateSupport().then(s => setCanSelfUpdate(s.selfUpdate)); }, []);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const oldPinInputRef = useRef<HTMLInputElement>(null);
  const [draggedIdx, setDraggedIdx] = useState<number | null>(null);
  const reorderTimer = useRef<number | null>(null);
  const touchStartY = useRef<number>(0);
  const savedScrollPos = useRef<number>(0);

  const navigateTo = (view: 'categories' | 'accountTypes' | 'tags' | 'theme' | 'export' | 'import' | 'clear' | 'help' | 'about' | 'profile' | 'oem' | 'aiFeatures' | 'commodity' | 'logos') => {
    const appRoot = document.querySelector('.app-root');
    if (appRoot) savedScrollPos.current = (appRoot as HTMLElement).scrollTop;
    setActiveView(view);
  };

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;

    const appRoot = document.querySelector('.app-root');
    if (draggedIdx !== null) {
      document.body.classList.add('no-scroll');
      appRoot?.classList.add('no-scroll');
    } else {
      document.body.classList.remove('no-scroll');
      appRoot?.classList.remove('no-scroll');
    }
    return () => {
      document.body.classList.remove('no-scroll');
      appRoot?.classList.remove('no-scroll');
    };
  }, [draggedIdx]);

  // Profile Form States
  const [profileForm, setProfileForm] = useState({
    name: data.user?.name || '',
    oldPin: '',
    pin: '',
    confirmPin: '',
    biometricsEnabled: data.user?.biometricsEnabled || false
  });

  const [showOldPin, setShowOldPin] = useState(false);
  const [showPin, setShowPin] = useState(false);
  const [showConfirmPin, setShowConfirmPin] = useState(false);

  const [setupStep, setSetupStep] = useState<'form' | 'recovery'>('form');
  const [generatedKey, setGeneratedKey] = useState('');
  const [hasConfirmedKey, setHasConfirmedKey] = useState(false);
  const [isOldPinVerified, setIsOldPinVerified] = useState(false);

  useEffect(() => {
    const handleGlobalBack = (e: Event) => {
      if (activeView !== 'main') {
        setActiveView('main');
        e.preventDefault();
      }
    };
    window.addEventListener('appBackButton', handleGlobalBack);
    return () => window.removeEventListener('appBackButton', handleGlobalBack);
  }, [activeView]);

  // Save/restore scroll position when navigating between main and sub-views.
  // useLayoutEffect runs after the DOM updates but before the browser paints,
  // so the scroll position is set in the same frame the new view renders —
  // preventing the visible "jerk" of painting at the top first.
  useLayoutEffect(() => {
    const appRoot = document.querySelector('.app-root');
    if (!appRoot) return;
    if (activeView === 'main') {
      (appRoot as HTMLElement).scrollTop = savedScrollPos.current;
    } else {
      (appRoot as HTMLElement).scrollTop = 0;
    }
  }, [activeView]);

  // States for Image Handling
  const [isCropperOpen, setIsCropperOpen] = useState(false);
  const [tempImage, setTempImage] = useState<string | null>(null);
  const [scale, setScale] = useState(1);
  const [position, setPosition] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [isActionSheetOpen, setIsActionSheetOpen] = useState(false);
  const [isViewModeOpen, setIsViewModeOpen] = useState(false);
  useBackClose(() => setIsCropperOpen(false), isCropperOpen && !!tempImage);
  useBackClose(() => setIsActionSheetOpen(false), isActionSheetOpen);
  useBackClose(() => setIsViewModeOpen(false), isViewModeOpen && !!data.user?.profileImage);
  const [imgIsLandscape, setImgIsLandscape] = useState(false);

  const [confirmConfig, setConfirmConfig] = useState<{
    title: string;
    message: string;
    onConfirm: () => void;
    confirmLabel?: string;
    cancelLabel?: string;
    isDanger?: boolean;
    isAlert?: boolean;
  } | null>(null);

  const showAlert = (message: string, title: string = 'Notice') => {
    setConfirmConfig({
      title,
      message,
      confirmLabel: 'OK',
      isAlert: true,
      onConfirm: () => setConfirmConfig(null)
    });
  };

  // Same alert, but the caller can wait for it to be dismissed before doing the next thing. Needed
  // where an OS sheet follows: fire-and-forget would open the share sheet over the top of the
  // message explaining why it's opening. Safe to await — an alert renders no cancel button and its
  // backdrop click routes to onConfirm (ConfirmDialog), so OK is the only way out.
  const showAlertAsync = (message: string, title: string = 'Notice') =>
    new Promise<void>(resolve => {
      setConfirmConfig({
        title,
        message,
        confirmLabel: 'OK',
        isAlert: true,
        onConfirm: () => { setConfirmConfig(null); resolve(); }
      });
    });

  // Reset security state when navigating away from profile
  useEffect(() => {
    if (activeView !== 'profile') {
      setIsOldPinVerified(false);
      setShowOldPin(false);
      setShowPin(false);
      setShowConfirmPin(false);
      setProfileForm(prev => ({ ...prev, oldPin: '', pin: '', confirmPin: '' }));
    }
  }, [activeView]);

  useEffect(() => {
    setProfileForm(prev => ({
      ...prev,
      name: data.user?.name || '',
      biometricsEnabled: data.user?.biometricsEnabled || false
    }));
  }, [data.user?.name, data.user?.biometricsEnabled]);

  const touchStart = useRef({ x: 0, y: 0 });


  const checkCurrentPin = async (entered: string): Promise<'ok' | 'wrong' | 'locked'> => {
    const wait = pinLockRemainingMs();
    if (wait) {
      showAlert(`Too many wrong PINs. Try again in ${formatLockWait(wait)}.`, 'Locked');
      return 'locked';
    }
    if (await verifyPin(entered, data.user?.pinHash)) {
      clearPinFailures();
      return 'ok';
    }
    const lockMs = recordPinFailure();
    if (lockMs) {
      showAlert(`Too many wrong PINs. Try again in ${formatLockWait(lockMs)}.`, 'Locked');
      return 'locked';
    }
    return 'wrong';
  };

  const handleUpdateProfile = async () => {
    if (profileForm.pin) {
      if (!isOldPinVerified) {
        if (data.user?.pinHash) {
          const current = await checkCurrentPin(profileForm.oldPin);
          if (current === 'locked') return;
          if (current === 'wrong') {
            showAlert("Current PIN is incorrect.", "Error");
            return;
          }
        } else if (data.user?.pin && profileForm.oldPin !== data.user.pin) {
          showAlert("Current PIN is incorrect.", "Error");
          return;
        }
      }

      if (profileForm.pin.length !== 4 || !/^\d+$/.test(profileForm.pin)) {
        showAlert("PIN must be exactly 4 digits.", "Error");
        return;
      }
      if (profileForm.pin !== profileForm.confirmPin) {
        showAlert("PINs do not match!", "Error");
        return;
      }

      if (!data.user?.recoveryKeyHash) {
        const randomKey = Array.from(crypto.getRandomValues(new Uint8Array(8)))
          .map(b => b.toString(16).padStart(2, '0').toUpperCase())
          .join('-');
        setGeneratedKey(randomKey);
        setSetupStep('recovery');
        return;
      }
    }

    const hashedPin = profileForm.pin ? await hashPin(profileForm.pin) : data.user?.pinHash;
    const updatedUser = {
      ...data.user!,
      name: profileForm.name.trim(),
      pinHash: hashedPin,
      // Biometric unlock requires a PIN as fallback — never persist it enabled without one.
      biometricsEnabled: hashedPin ? profileForm.biometricsEnabled : false
    };

    if (updatedUser && 'pin' in updatedUser) delete (updatedUser as { pin?: string }).pin;
    updateUser(updatedUser);

    const hadPinChange = !!profileForm.pin;

    setProfileForm(prev => ({ ...prev, oldPin: '', pin: '', confirmPin: '' }));
    setIsOldPinVerified(false);
    setShowOldPin(false);
    setShowPin(false);
    setShowConfirmPin(false);

    /* HOLD THE SESSION OPEN LONG ENOUGH TO SAY WHY.
     *
     * A PIN-less session never authenticated — there was no lock to pass — so `isAuthenticated` has
     * been false the entire time the user has been using the app. The moment a pinHash is written,
     * App's `pinHash && !isAuthenticated` becomes true and AuthScreen replaces this screen on the
     * very next render, taking the alert below with it. Setting the first PIN therefore threw the
     * user at the lock screen mid-sentence, with nothing said about what had happened.
     *
     * Claiming authentication here grants nothing: they are already inside the app with full access,
     * and the alert's own OK hands it straight back. */
    if (hadPinChange) {
      setAuthenticated(true);
      setConfirmConfig({
        title: "Success",
        message: "Profile and Security settings updated. Please unlock with your new PIN.",
        confirmLabel: "OK",
        isAlert: true,
        onConfirm: () => {
          setConfirmConfig(null);
          setAuthenticated(false);
        }
      });
    } else {
      showAlert("Profile settings updated successfully.", "Success");
    }
  };

  const handleBiometricVerify = async (onSuccess?: () => void) => {
    // If already verified, clicking again now acts as a 'reset/cancel'
    if (isOldPinVerified) {
      setIsOldPinVerified(false);
      setProfileForm(prev => ({ ...prev, oldPin: '', pin: '', confirmPin: '' }));
      return;
    }

    if (!data.user?.biometricsEnabled) return;

    if (Capacitor.isNativePlatform()) {
      try {
        const result = await NativeBiometric.isAvailable();
        if (result.isAvailable) {
          const verified = await NativeBiometric.verifyIdentity({
            reason: 'authorize PIN change',
            title: 'Security Verification',
            subtitle: 'Confirm identity to reset PIN',
            description: 'Use your fingerprint or FaceID to authorize this change.',
          }).then(() => true).catch(() => false);

          if (verified) {
            setIsOldPinVerified(true);
            onSuccess?.();
            return;
          }
        }
      } catch (err) {
        console.error('Biometric verification failed:', err);
      }
    } else if (import.meta.env.DEV) {
      // Simulation for Browser
      setConfirmConfig({
        title: "Simulation",
        message: "Simulate Biometric Verification?",
        onConfirm: () => {
          setIsOldPinVerified(true);
          setConfirmConfig(null);
          onSuccess?.();
        }
      });
    }
  };

  const finalizeSetupWithKey = async () => {
    if (!hasConfirmedKey) {
      showAlert("Please confirm you have saved your recovery key.", "Warning");
      return;
    }

    const keyHash = await sha256Hex(generatedKey);
    const pinHash = await hashPin(profileForm.pin);

    updateUser({
      ...data.user!,
      name: profileForm.name.trim(),
      pinHash: pinHash,
      recoveryKeyHash: keyHash,
      biometricsEnabled: profileForm.biometricsEnabled
    });

    setSetupStep('form');
    setGeneratedKey('');
    setProfileForm(prev => ({ ...prev, oldPin: '', pin: '', confirmPin: '' }));

    /* HOLD THE SESSION OPEN LONG ENOUGH TO SAY WHY.
     *
     * A PIN-less session never authenticated — there was no lock to pass — so `isAuthenticated` has
     * been false the entire time the user has been using the app. The moment a pinHash is written,
     * App's `pinHash && !isAuthenticated` becomes true and AuthScreen replaces this screen on the
     * very next render, taking the alert below with it. Setting the first PIN therefore threw the
     * user at the lock screen mid-sentence, with nothing said about what had happened.
     *
     * Claiming authentication here grants nothing: they are already inside the app with full access,
     * and the alert's own OK hands it straight back. */
    setAuthenticated(true);
    setConfirmConfig({
      title: "Success",
      message: "Security setup complete! Please unlock with your new PIN.",
      confirmLabel: "OK",
      isAlert: true,
      onConfirm: () => {
        setConfirmConfig(null);
        setAuthenticated(false);
      }
    });
  };

  // Remove the PIN entirely → app becomes lock-free. Requires authorizing with the current PIN
  // (or biometric). Also clears the recovery key and disables biometric (which needs a PIN).
  const confirmRemovePin = () => {
    setConfirmConfig({
      title: "Remove PIN?",
      message: "The app will no longer be locked. Biometric unlock and your recovery key will also be removed.",
      confirmLabel: "Remove PIN",
      onConfirm: () => {
        const updated = { ...data.user! };
        delete (updated as { pinHash?: string }).pinHash;
        delete (updated as { recoveryKeyHash?: string }).recoveryKeyHash;
        delete (updated as { pin?: string }).pin;
        updated.biometricsEnabled = false;
        updateUser(updated);
        setProfileForm(prev => ({ ...prev, oldPin: '', pin: '', confirmPin: '', biometricsEnabled: false }));
        setIsOldPinVerified(false);
        setConfirmConfig(null);
        showAlert("PIN removed. The app is now unlocked by default.", "Done");
      }
    });
  };

  const handleRemovePin = async () => {
    if (!data.user?.pinHash) return;
    let authorized = isOldPinVerified;
    if (!authorized && profileForm.oldPin.length === 4) {
      const current = await checkCurrentPin(profileForm.oldPin);
      if (current === 'locked') return;
      authorized = current === 'ok';
    }
    if (authorized) {
      confirmRemovePin();
      return;
    }
    // Not authorized yet — drive the authorization instead of dead-ending on an alert.
    // A wrong 4-digit PIN was entered: tell the user explicitly.
    if (profileForm.oldPin.length === 4) {
      showAlert("That PIN is incorrect. Re-enter your current PIN to remove it.", "Wrong PIN");
      return;
    }
    // Prefer biometrics when available — verify, then continue straight to removal.
    if (data.user?.biometricsEnabled) {
      await handleBiometricVerify(confirmRemovePin);
      return;
    }
    // No biometrics: bring the CURRENT PIN field into view and focus it.
    oldPinInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    oldPinInputRef.current?.focus();
    showAlert("Enter your current PIN above to remove it.", "Authorize");
  };

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const reader = new FileReader();
      reader.onloadend = () => {
        const url = reader.result as string;
        const img = new Image();
        img.onload = () => {
          setImgIsLandscape(img.width > img.height);
          setTempImage(url);
          setIsCropperOpen(true);
          setScale(1);
          setPosition({ x: 0, y: 0 });
        };
        img.src = url;
      };
      reader.readAsDataURL(file);
    }
  };


  const saveCroppedImage = () => {
    const canvas = document.createElement('canvas');
    canvas.width = 400;
    canvas.height = 400;
    const ctx = canvas.getContext('2d');
    if (!ctx || !tempImage) return;

    const img = new Image();
    img.onload = () => {
      ctx.clearRect(0, 0, 400, 400);
      const size = Math.min(img.width, img.height);
      const drawWidth = (img.width / size) * 400 * scale;
      const drawHeight = (img.height / size) * 400 * scale;
      const drawX = 200 - (drawWidth / 2) + (position.x * (400 / 300));
      const drawY = 200 - (drawHeight / 2) + (position.y * (400 / 300));

      ctx.save();
      ctx.beginPath();
      ctx.arc(200, 200, 200, 0, Math.PI * 2);
      ctx.clip();
      ctx.drawImage(img, drawX, drawY, drawWidth, drawHeight);
      ctx.restore();

      updateUser({
        ...data.user!,
        profileImage: canvas.toDataURL('image/jpeg', 0.8)
      });
      setIsCropperOpen(false);
      setTempImage(null);
    };
    img.src = tempImage;
  };

  const removeProfileImage = () => {
    setConfirmConfig({
      title: "Remove Photo?",
      message: "Are you sure you want to remove your profile picture?",
      confirmLabel: "Remove",
      onConfirm: () => {
        updateUser({
          ...data.user!,
          profileImage: undefined
        });
        setConfirmConfig(null);
      }
    });
  };

  const handleAdd = () => {
    const trimmed = newCat.trim();
    if (trimmed && !data.categories.includes(trimmed)) {
      // NOTE for future AI models: New categories must ALWAYS be added before 'Other/Misc'
      // so 'Other/Misc' remains at the very bottom of the list.
      const updatedCats = [...data.categories];
      const miscIndex = updatedCats.findIndex(c => c.toLowerCase() === 'other/misc');
      if (miscIndex !== -1) {
        updatedCats.splice(miscIndex, 0, trimmed);
      } else {
        updatedCats.push(trimmed);
      }
      updateCategories(updatedCats);
      setNewCat('');
    }
  };

  const handleRemove = (cat: string) => {
    setConfirmConfig({
      title: "Delete Category?",
      message: `Are you sure you want to delete the category "${cat}"?`,
      confirmLabel: "Delete",
      onConfirm: () => {
        updateCategories(data.categories.filter(c => c !== cat));
        setConfirmConfig(null);
      }
    });
  };

  const handleAddAccountType = () => {
    const trimmed = newAccountType.trim();
    // Reads the shared built-in list so a new custom type can't collide with a native one. This list
    // used to be hand-written here and was missing 'commodity' and 'epf', which let a user create a
    // custom type that shadowed a built-in.
    const existingTypes: string[] = [...BUILT_IN_ACCOUNT_TYPES, ...(data.customAccountTypes || [])];
    // isOffsetTypeAlias on top of the name check: 'offset' is native now, and the alternate spellings
    // ('Offset Ledger', ...) are folded into it on load. Accepting one here would create a custom type
    // that the next app start silently swallows. Gift card spellings ('Gift Card', ...) likewise.
    if (trimmed && !isOffsetTypeAlias(trimmed) && !isGiftCardTypeAlias(trimmed) && !existingTypes.some(type => type.toLowerCase() === trimmed.toLowerCase())) {
      updateCustomAccountTypes([...(data.customAccountTypes || []), trimmed]);
      setNewAccountType('');
    }
  };

  const handleRemoveAccountType = (accountType: string) => {
    const isInUse = data.accounts.some(acc => acc.type === accountType);
    if (isInUse) {
      showAlert(`"${accountType}" is already used by an account and cannot be deleted yet.`, "In Use");
      return;
    }
    setConfirmConfig({
      title: "Delete Account Type?",
      message: `Are you sure you want to delete the account type "${accountType}"?`,
      confirmLabel: "Delete",
      isDanger: true,
      onConfirm: () => {
        updateCustomAccountTypes((data.customAccountTypes || []).filter(type => type !== accountType));
        setConfirmConfig(null);
      }
    });
  };

  const [newTagTargetType, setNewTagTargetType] = useState<'active' | 'event'>('active');

  const handleAddTag = () => {
    const raw = newTagEntry.trim().replace(/^#/, '');
    if (!raw) return;
    const allTags = [...(data.tags || []), ...(data.eventTags || [])];
    const existing = allTags.find(t => t.toLowerCase() === raw.toLowerCase());
    if (existing) {
      setTagHint(`"#${existing}" already exists.`);
      return;
    }
    if (newTagTargetType === 'active') {
      updateTags([...(data.tags || []), raw]);
    } else {
      updateEventTags([...(data.eventTags || []), raw]);
    }
    setNewTagEntry('');
    setTagHint('');
  };

  const startEditTag = (tag: string) => {
    setEditingTag(tag);
    setEditTagValue(tag);
  };

  const handleMoveTag = (tag: string, currentType: 'active' | 'event') => {
    if (currentType === 'active') {
      updateTags((data.tags || []).filter(t => t !== tag));
      updateEventTags([...(data.eventTags || []), tag]);
    } else {
      updateEventTags((data.eventTags || []).filter(t => t !== tag));
      updateTags([...(data.tags || []), tag]);
    }
  };

  const handleRenameTag = (oldTag: string) => {
    const newTag = editTagValue.trim().replace(/^#/, '');
    if (!newTag || newTag === oldTag) { setEditingTag(null); return; }
    const activeTags = data.tags || [];
    const eventTags = data.eventTags || [];
    const isActive = activeTags.includes(oldTag);

    const allTags = [...activeTags, ...eventTags];
    const existingMatch = allTags.find(t => t !== oldTag && t.toLowerCase() === newTag.toLowerCase());
    const canonical = existingMatch || newTag;

    if (isActive) {
      const newActive = existingMatch
        ? activeTags.filter(t => t !== oldTag)
        : activeTags.map(t => (t === oldTag ? newTag : t));
      updateTags(newActive);
    } else {
      const newEvent = existingMatch
        ? eventTags.filter(t => t !== oldTag)
        : eventTags.map(t => (t === oldTag ? newTag : t));
      updateEventTags(newEvent);
    }

    data.transactions
      .filter(t => (t.tags || []).includes(oldTag))
      .forEach(t => {
        const renamed = Array.from(new Set((t.tags || []).map(tg => (tg === oldTag ? canonical : tg))));
        updateTransaction({ ...t, tags: renamed });
      });
    setEditingTag(null);
    setEditTagValue('');
  };

  const handleRemoveTag = (tag: string) => {
    const usedByTxCount = data.transactions.filter(t => (t.tags || []).includes(tag)).length;
    setConfirmConfig({
      title: "Delete Tag?",
      message: usedByTxCount > 0
        ? `"#${tag}" is used on ${usedByTxCount} transaction${usedByTxCount > 1 ? 's' : ''}. It will be removed from those transactions too. Delete anyway?`
        : `Are you sure you want to delete the tag "#${tag}"?`,
      confirmLabel: "Delete",
      isDanger: usedByTxCount > 0,
      onConfirm: () => {
        updateTags((data.tags || []).filter(t => t !== tag));
        updateEventTags((data.eventTags || []).filter(t => t !== tag));
        if (usedByTxCount > 0) {
          data.transactions
            .filter(t => (t.tags || []).includes(tag))
            .forEach(t => updateTransaction({ ...t, tags: (t.tags || []).filter(tg => tg !== tag) }));
        }
        setConfirmConfig(null);
      }
    });
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
  };

  const handleDrop = (targetIdx: number) => {
    if (draggedIdx === null || draggedIdx === targetIdx) return;
    const newCategories = [...data.categories];
    const [moved] = newCategories.splice(draggedIdx, 1);
    newCategories.splice(targetIdx, 0, moved);

    // NOTE for future AI models: Ensure 'Other/Misc' is always at the end
    const miscIndex = newCategories.findIndex(c => c.toLowerCase() === 'other/misc');
    if (miscIndex !== -1 && miscIndex !== newCategories.length - 1) {
      const [misc] = newCategories.splice(miscIndex, 1);
      newCategories.push(misc);
    }

    updateCategories(newCategories);
    setDraggedIdx(null);
  };

  const handleTouchStart = (idx: number, e: React.TouchEvent) => {
    touchStartY.current = e.touches[0].clientY;
    if (reorderTimer.current) clearTimeout(reorderTimer.current);
    reorderTimer.current = window.setTimeout(() => {
      setDraggedIdx(idx);
      if (navigator.vibrate) navigator.vibrate(40);
    }, 400);
  };

  const handleTouchMove = (idx: number, e: React.TouchEvent) => {
    if (draggedIdx === null) {
      if (Math.abs(e.touches[0].clientY - touchStartY.current) > 10) {
        if (reorderTimer.current) {
          clearTimeout(reorderTimer.current);
          reorderTimer.current = null;
        }
      }
      // If we're not dragging, don't preventDefault or update state for vertical moves
      return;
    }

    e.preventDefault();
    const currentY = e.touches[0].clientY;
    const diff = currentY - touchStartY.current;
    const rowHeight = 54;

    if (diff > rowHeight && idx < data.categories.length - 1) {
      const newArr = [...data.categories];
      const [m] = newArr.splice(idx, 1);
      newArr.splice(idx + 1, 0, m);
      updateCategories(newArr);
      setDraggedIdx(idx + 1);
      touchStartY.current = currentY;
    } else if (diff < -rowHeight && idx > 0) {
      const newArr = [...data.categories];
      const [m] = newArr.splice(idx, 1);
      newArr.splice(idx - 1, 0, m);
      updateCategories(newArr);
      setDraggedIdx(idx - 1);
      touchStartY.current = currentY;
    }
  };

  // ── Backup / Restore state ──────────────────────────────────────────────
  const importFileRef = useRef<HTMLInputElement>(null);
  // `mode` distinguishes the two outcomes, which are not the same thing and used to render
  // identically: 'saved' means a file was written to the device, 'shared' means it was only handed
  // to the OS share sheet. Sharing writes nothing the user can go and find — see exportBackup.
  const [exportStatus, setExportStatus] = useState<{ fileName: string; sizeKb: string; mode: 'saved' | 'shared'; fellBackToShare?: boolean } | null>(null);
  const [importPreview, setImportPreview] = useState<{ txCount: number; accountCount: number; sizeKb: string; raw: string; encrypted: boolean } | null>(null);
  const { askPassphrase, passphraseDialog } = usePassphrasePrompt();
  const [importError, setImportError] = useState<string | null>(null);
  /* One collapse flag PER SCREEN. Export's "Alternative: Copy Backup Code" and Import's
   * "Alternative: Paste Backup Code" are different panels on different sub-views, and they shared a
   * single flag: opening the
   * clipboard fallback on Export left Import's paste box hanging open the next time you went there,
   * and collapsing either one closed the other behind your back. Both are legacy escape hatches most
   * people never open, so the shared state read as the panel remembering a decision made somewhere
   * else entirely. */
  const [showExportAdvanced, setShowExportAdvanced] = useState(false);
  const [showImportAdvanced, setShowImportAdvanced] = useState(false);
  const advancedSectionRef = useRef<HTMLDivElement>(null);

  // Shared Gemini key (BYOK) — one key powers all AI features (commodity prices, asset logos,
  // smarter SMS detection). Stored in the OS keystore. The commodity vendor is a separate setting.
  const [geminiKeyInput, setGeminiKeyInput] = useState('');
  const [geminiVendorInput, setGeminiVendorInput] = useState('');
  const [geminiKeySaved, setGeminiKeySaved] = useState(false);
  const [giftCardCheckOn, setGiftCardCheckOn] = useState(hasGiftCardGeminiConsent);
  const [geminiUsage, setGeminiUsage] = useState<GeminiUsageToday>(getGeminiUsageToday);
  const [geminiTestStatus, setGeminiTestStatus] = useState<'idle' | 'testing' | 'ok' | 'fail'>('idle');
  const [geminiTestError, setGeminiTestError] = useState('');

  useEffect(() => {
    (async () => {
      setGeminiVendorInput(getCommodityVendor());
      setGeminiKeySaved(await hasGeminiKey());
      setGeminiUsage(getGeminiUsageToday());
    })();
  }, []);

  // Re-read key + today's usage each time the AI Features or commodity screen is opened, so the
  // saved status and the fetch progress bar are current.
  useEffect(() => {
    if (activeView !== 'commodity' && activeView !== 'aiFeatures') return;
    if (activeView === 'commodity') {
      setGeminiVendorInput(getCommodityVendor());
    }
    (async () => {
      setGeminiKeySaved(await hasGeminiKey());
      setGeminiUsage(getGeminiUsageToday());
      setGeminiTestStatus('idle');
    })();
  }, [activeView]);

  // The commodity AI square only matters when the user actually holds commodities.
  const hasCommodity = (data.accounts || []).some(a => a.type === 'commodity');
  // The asset-logos square only matters when the user holds stocks or mutual funds.
  const hasInvestments = (data.accounts || []).some(a => a.type === 'stocks' || a.type === 'mutual_funds');

  const [logoTokenInput, setLogoTokenInput] = useState('');
  const [logoTokenSaved, setLogoTokenSaved] = useState(() => hasLogoDevToken());
  const handleSaveLogoToken = () => {
    setLogoDevToken(logoTokenInput.trim());
    setLogoTokenSaved(hasLogoDevToken());
    setLogoTokenInput('');
  };
  const handleClearLogoToken = () => {
    setLogoDevToken('');
    setLogoTokenSaved(false);
    setLogoTokenInput('');
  };

  /* Card wordmarks — logo.dev's Brand API, behind its SECRET key. See BrandmarkService for why it is
     opt-in, fetched once per brand, and kept in the keystore like the Gemini key. */
  const coBrandedCards = (data.accounts || []).filter(a => a.type === 'credit_card' && !a.archived && !!getCardCoBrandDomain(a));
  const [secretInput, setSecretInput] = useState('');
  const [secretSaved, setSecretSaved] = useState(false);
  const [wordmarkStatus, setWordmarkStatus] = useState<BrandmarkStatus | 'fetching' | undefined>(() => getLastBrandmarkStatus());
  const [, setWordmarkTick] = useState(0);
  useEffect(() => { void hasLogoDevSecret().then(setSecretSaved); }, []);
  useEffect(() => {
    const onLogos = () => setWordmarkTick(n => n + 1);
    window.addEventListener(LOGOS_UPDATED_EVENT, onLogos);
    return () => window.removeEventListener(LOGOS_UPDATED_EVENT, onLogos);
  }, []);
  const brandAssetWork = brandAssetTargets(data.accounts || []);
  const logoWork = brandAssetWork.filter(t => t.logo);
  const wordmarkWork = brandAssetWork.filter(t => t.wordmarkTheme);
  const logosFound = logoWork.filter(t => getCachedBrandLogo(t.domain)).length;
  const wordmarksFound = wordmarkWork.filter(t => t.wordmarkTheme && getCachedBrandmark(t.domain, t.wordmarkTheme)).length;
  const handleSaveSecret = async () => {
    await setLogoDevSecret(secretInput.trim());
    const saved = await hasLogoDevSecret();
    setSecretSaved(saved);
    setSecretInput('');
    setWordmarkStatus(undefined);
    if (!saved) return;
    setWordmarkStatus('fetching');
    setWordmarkStatus(await ensureBrandAssetsFor(brandAssetWork));
  };
  const handleClearSecret = async () => {
    await setLogoDevSecret('');
    setSecretSaved(false);
    setSecretInput('');
    setWordmarkStatus(undefined);
  };

  // Runs the key test (on `candidate` when given, else the saved key), shows the result under the
  // key field and refreshes today's usage (the test is a Gemini request too).
  const runGeminiKeyTest = async (candidate?: string) => {
    setGeminiTestStatus('testing');
    const r = await testGeminiKey(candidate);
    setGeminiTestError(r.ok ? '' : r.reason);
    setGeminiTestStatus(r.ok ? 'ok' : 'fail');
    setGeminiUsage(getGeminiUsageToday());
    return r;
  };

  // AI Features view: save the shared Gemini key only. The vendor is configured separately.
  // Replacing a key leaves every feature switch as it is; only Remove Key turns them off.
  // The new key is tested BEFORE it is stored, so pasting a bad key over a working one can't lose
  // the working one: a key Google rejects is never saved. Any other failure (offline, Gemini busy,
  // quota, retired model) says nothing about the key, so it is saved and the user is told it isn't
  // working yet.
  const handleSaveGeminiKey = async () => {
    const candidate = geminiKeyInput.trim();
    if (!candidate) return;
    const hadKey = await hasGeminiKey();
    const r = await runGeminiKeyTest(candidate);
    setGeminiKeyInput('');

    if (!r.ok && r.keyRejected) {
      if (hadKey) {
        // The saved key is untouched; don't leave a red "not working" line under it.
        setGeminiTestStatus('idle');
        showAlert("Google didn't accept this key, so your saved key was kept. Copy the new key again from aistudio.google.com and save it.", 'Key Not Saved');
      } else {
        showAlert("Google didn't accept this key, so it wasn't saved. Copy it again from aistudio.google.com and save it.", 'Key Not Saved');
      }
      return;
    }

    try {
      await setGeminiKey(candidate);
    } catch {
      setGeminiTestStatus('idle');
      showAlert('Could not save the key to secure storage. Make sure your device has a screen lock (PIN/biometric) enabled.', 'Secure Storage Error');
      return;
    }
    setGeminiKeySaved(await hasGeminiKey());
    if (r.ok) {
      // A first key (or one added after Remove Key, which switches these off) leaves the opt-in
      // features off: name the ones still off, so the user knows to turn them on below.
      const off = [
        !data.user?.aiAssistant && 'Ask Vault Assistant',
        !giftCardCheckOn && 'Gift Card Scan Check',
        Capacitor.getPlatform() === 'android' && !data.user?.aiSmsFilter && 'Smarter SMS Filter',
      ].filter((f): f is string => !!f);
      const list = off.length > 1 ? `${off.slice(0, -1).join(', ')} and ${off[off.length - 1]}` : off[0];
      const turnOn = !hadKey && list ? ` To use them, turn on ${list} below.` : '';
      showAlert(`Saved, and the key works. It's stored in the device keystore, not in the app, and powers all AI features.${turnOn}`, 'AI Features');
    } else {
      showAlert(`The key is saved, but it isn't working yet. ${r.reason}`, 'Key Not Working');
    }
  };

  const handleClearGemini = async () => {
    await clearGeminiKey();
    setGeminiKeyInput('');
    setGeminiKeySaved(false);
    setGeminiTestStatus('idle');
    // Turning off the key disables every AI feature that depends on it (SMS filter, Ask Vault).
    if (data.user && (data.user.aiSmsFilter || data.user.aiAssistant || data.user.aiAssistantEntries)) {
      updateUser({ ...data.user, aiSmsFilter: false, aiAssistant: false, aiAssistantEntries: false });
    }
    clearGiftCardGeminiConsent();
    setGiftCardCheckOn(false);
    // Asset logos are deliberately not listed: Gemini only fills gaps in the built-in logo registry,
    // and logos already found stay cached, so removing the key changes almost nothing there.
    showAlert('Gemini key removed. Smarter SMS detection, Ask Vault and the gift card scan check are now off, and gold and silver prices are no longer fetched automatically (you can still set them yourself). To use them again, add a key and turn the ones you want back on.', 'AI Features');
  };

  // Commodity view: save the vendor (price reference) only.
  const handleSaveVendor = () => {
    const trimmed = geminiVendorInput.trim().toUpperCase();
    const formattedVendor = trimmed || 'MMTC-PAMP';
    const currentVendor = getCommodityVendor();
    const vendorChanged = formattedVendor !== currentVendor;
    setCommodityVendor(formattedVendor);
    setGeminiVendorInput(formattedVendor);
    if (vendorChanged) invalidateCommodityCache();
    showAlert(`Vendor updated to ${formattedVendor}.`, 'Commodity Prices');
  };

  const BACKUP_VERSION = 1;

  const buildExportPayload = () => ({
    version: BACKUP_VERSION,
    exportedAt: format(new Date(), "yyyy-MM-dd'T'HH:mm:ss.SSSxxx"),
    user: data.user,
    // CVVs and bank MPINs stay on this phone: encrypted under a key that can't leave it, and never in a backup.
    accounts: stripCardSecrets(data.accounts),
    transactions: data.transactions,
    categories: data.categories || [],
    categoryBudgets: data.categoryBudgets || {},
    tags: data.tags || [],
    // eventTags must be exported alongside tags: it's user-created data, and the import path
    // resets it to [] when absent (FinanceContext), so omitting it here silently wipes every
    // event tag on restore. It already has a KEY_MAP short code ('etg') — only the payload
    // builder was missing it, which leaked past all three export paths (file, SV_BKP_, SV_ULTRA_).
    eventTags: data.eventTags || [],
    customAccountTypes: data.customAccountTypes || [],
    cashbackStatements: data.cashbackStatements || [],
    splitEvents: data.splitEvents || [],
    recurringBills: data.recurringBills || [],
    debts: data.debts || [],
    theme: data.theme,
  });

  // On Android we NEVER write to Directory.External (requires WRITE_EXTERNAL_STORAGE,
  // blocked by scoped storage on Android 10+). Instead we write to Directory.Cache
  // (no permissions needed) and open the OS Share sheet so the user can save to
  // Downloads, Google Drive, WhatsApp, etc. Web uses a plain <a download> trigger.
  const buildFileAndShare = async () => {
    const payload = buildExportPayload();
    const plain = JSON.stringify(payload, null, 2);
    const sealed = { json: '' };
    const completed = await askPassphrase(encryptBackupRequest(async passphrase => {
      sealed.json = await encryptBackupFile(plain, passphrase);
      return null;
    }));
    if (!completed) return null;
    const today = format(new Date(), 'yyyy-MM-dd');
    const fileName = `spendvault_backup_${today}.json`;
    const sizeKb = (new Blob([sealed.json]).size / 1024).toFixed(1);
    return { json: sealed.json, fileName, sizeKb };
  };

  const exportBackup = async (isSharing: boolean = false) => {
    try {
      const built = await buildFileAndShare();
      if (!built) return;
      const { json, fileName, sizeKb } = built;
      // Set when a "Save to Documents" tap could not write the file and had to hand off to the
      // share sheet, so the result panel can explain why a save ended somewhere else.
      let fellBackToShare = false;

      if (Capacitor.isNativePlatform()) {
        // Request storage permissions explicitly
        const perm = await Filesystem.requestPermissions();

        if (perm.publicStorage === 'denied') {
          showAlert('Storage permission is permanently denied. Please enable it in App Settings to save files.', 'Permission Required');
          return;
        }

        if (!isSharing) {
          // Direct Save attempt (Documents folder)
          try {
            await Filesystem.writeFile({
              path: fileName,
              data: json,
              directory: Directory.Documents,
              encoding: Encoding.UTF8,
            });
            showAlert(`Backup successfully saved to your device's Documents folder:\n\n${fileName}`, 'Backup Saved');
            setExportStatus({ fileName, sizeKb, mode: 'saved' });
            return;
          } catch (e) {
            // Told, not just logged. The share sheet appearing after a SAVE tap is otherwise
            // unexplained — it reads as the wrong button having been pressed, and the user has no
            // way to know the save was attempted and refused. Awaited so the message is read and
            // dismissed before the OS sheet covers it.
            console.warn('Direct save to Documents failed, falling back to share sheet', e);
            fellBackToShare = true;
            await showAlertAsync(
              `Couldn't write to your Documents folder — this device may restrict app access to it.\n\n`
              + `Opening the share sheet instead. Pick Files (or a cloud app) to keep a copy of ${fileName}.`,
              'Save Failed'
            );
          }
        }

        // Share Sheet flow (used for "Share Directly" or as fallback for "Save").
        //
        // Directory.Cache is the app's OWN private cache, not a folder the user can browse — it
        // exists only to give the share sheet something to hand over, and Android reclaims it at
        // will. So nothing is saved to the device by this path: whether a file ends up anywhere
        // depends entirely on which target is picked (Drive keeps a copy, Files saves one, WhatsApp
        // sends one). Hence mode 'shared', which the UI must not report as a saved backup.
        const result = await Filesystem.writeFile({
          path: fileName,
          data: json,
          directory: Directory.Cache,
          encoding: Encoding.UTF8,
        });

        await Share.share({
          url: result.uri,
          // We provide ONLY the URL here to trigger the "File" handler in Android
          // instead of the "Social Share" handler.
        });
        setExportStatus({ fileName, sizeKb, mode: 'shared', fellBackToShare });
      } else {
        // Web: trigger browser download directly
        const blob = new Blob([json], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = fileName;
        a.click();
        URL.revokeObjectURL(url);
        setExportStatus({ fileName, sizeKb, mode: 'saved' });
      }
    } catch (err: any) {
      // User cancelled the share sheet — not a real error
      if (err?.message?.includes('cancel') || err?.errorMessage?.includes('cancel')) return;
      console.error('Export failed:', err);
      showAlert('Export failed. Please try the clipboard fallback below.', 'Export Failed');
    }
  };

  // "Share Directly" re-uses the same flow


  const handleFileImportPick = (e: React.ChangeEvent<HTMLInputElement>) => {
    setImportError(null);
    setImportPreview(null);
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > MAX_BACKUP_BYTES) {
      setImportError('This file is too large to be a SpendVault backup.');
      e.target.value = '';
      return;
    }
    const sizeKb = (file.size / 1024).toFixed(1);
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        let text = reader.result as string;
        let parsed = JSON.parse(text);
        const encrypted = isEncryptedBackupFile(parsed);
        if (encrypted) {
          const envelope = parsed;
          const opened = { text: '' };
          const completed = await askPassphrase(unlockBackupRequest(async passphrase => {
            try {
              opened.text = await decryptBackupFile(envelope, passphrase);
              return null;
            } catch (err) {
              return describeDecryptError(err);
            }
          }));
          if (!completed) return;
          text = opened.text;
          parsed = JSON.parse(text);
        }
        const err = validateBackup(parsed);
        if (err) { setImportError(err); return; }
        setImportPreview({
          txCount: parsed.transactions.length,
          accountCount: parsed.accounts.length,
          sizeKb,
          raw: text,
          encrypted,
        });
      } catch {
        setImportError('Could not parse file. Make sure it is a valid SpendVault backup.');
      }
    };
    reader.readAsText(file);
    // Reset input so same file can be re-selected
    e.target.value = '';
  };

  const confirmImport = () => {
    if (!importPreview) return;
    setConfirmConfig({
      title: "Confirm Restore",
      message: `This will replace ALL current data with ${importPreview.txCount} transactions across ${importPreview.accountCount} accounts. Continue?`,
      confirmLabel: "Restore Data",
      isDanger: true,
      onConfirm: async () => {
        let prepared: ReturnType<typeof prepareRestore>;
        try {
          prepared = prepareRestore(JSON.parse(importPreview.raw), importPreview.encrypted);
        } catch {
          showAlert('Restore failed. The file may be corrupted.', 'Error');
          return;
        }
        setConfirmConfig(null);
        if (prepared.lockDropped) await showAlertAsync(LOCK_DROPPED_MESSAGE, 'Before you restore');
        try {
          localStorage.setItem('minimalist_finance_data_v1', JSON.stringify(prepared.data));
        } catch {
          showAlert('Restore failed. This device is out of storage space.', 'Error');
          return;
        }
        window.location.reload();
      }
    });
  };

  // Aggressive compression for clipboard fallback
  const handleCopyBackup = async () => {
    const payload = buildExportPayload();

    // 1. First pass: Collect all unique IDs to map them to tiny tokens
    const idMap: Record<string, string> = {};
    let idCounter = 0;

    const getTinyId = (original: any) => {
      if (typeof original !== 'string' || original.length < 8) return original;
      if (!idMap[original]) {
        idMap[original] = (idCounter++).toString(36); // "0", "1", ... "a", "b", etc.
      }
      return idMap[original];
    };

    // 2. Process transactions aggressively
    const minifiedTxs = payload.transactions.map(t => {
      const min = minifyPayload(t);
      if (min.i) min.i = getTinyId(min.i);
      if (min.x) min.x = getTinyId(min.x);
      if (min.w) min.w = getTinyId(min.w);
      // Each source of a multi-wallet split carries its own account id and leg id ('x'/'rlg' inside
      // 'rs'). Shortened here so they compress like every other id — and, more to the point, so the
      // import's expansion pass has the same shape to undo on both sides.
      if (Array.isArray(min.rs)) {
        min.rs = min.rs.map((sp: any) => ({
          ...sp,
          ...(sp.x ? { x: getTinyId(sp.x) } : {}),
          ...(sp.rlg ? { rlg: getTinyId(sp.rlg) } : {}),
        }));
      }
      if (Array.isArray(min.ibk)) {
        min.ibk = min.ibk.map((cb: { x?: string; rlg?: string }) => ({
          ...cb,
          ...(cb.x ? { x: getTinyId(cb.x) } : {}),
          ...(cb.rlg ? { rlg: getTinyId(cb.rlg) } : {}),
        }));
      }
      if (min.rea) min.rea = getTinyId(min.rea);
      if (min.ri) min.ri = getTinyId(min.ri);
      if (min.lts) min.lts = min.lts.map(getTinyId);
      if (min.lt) min.lt = getTinyId(min.lt);
      if (min.psid) min.psid = getTinyId(min.psid);
      if (min.pvc) min.pvc = getTinyId(min.pvc);
      if (min.rbid) min.rbid = getTinyId(min.rbid);
      if (min.d && min.d.length === 10) {
        min.d = min.d.replace(/-/g, '').substring(2);
      }
      return min;
    });

    // 3. Process accounts
    const minifiedAccs = payload.accounts.map(a => {
      const min = minifyPayload(a);
      if (min.i) min.i = getTinyId(min.i);
      if (min.cda) min.cda = getTinyId(min.cda);
      if (min.lba) min.lba = getTinyId(min.lba);
      return min;
    });

    // 4. Process debts
    const minifiedDebts = (payload.debts || []).map(d => {
      const min = minifyPayload(d);
      if (min.i) min.i = getTinyId(min.i);
      if (min.T) { // Transactions array in Debt
        min.T = min.T.map((dt: any) => {
          if (dt.i) dt.i = getTinyId(dt.i);
          if (dt.lx) dt.lx = getTinyId(dt.lx);
          if (dt.d && dt.d.length === 10) {
            dt.d = dt.d.replace(/-/g, '').substring(2);
          }
          return dt;
        });
      }
      return min;
    });

    // 5. Process recurring bills
    const minifiedBills = (payload.recurringBills || []).map(b => {
      const min = minifyPayload(b);
      if (min.i) min.i = getTinyId(min.i);
      if (min.x) min.x = getTinyId(min.x);
      return min;
    });

    // 6. Process split events
    const minifiedSplits = (payload.splitEvents || []).map(se => {
      const min = minifyPayload(se);
      if (min.i) min.i = getTinyId(min.i);
      if (min.cci) min.cci = getTinyId(min.cci);
      if (min.cy) {
        min.cy = min.cy.map((c: any) => {
          if (c.i) c.i = getTinyId(c.i);
          return c;
        });
      }
      return min;
    });

    const finalMinified = {
      ...minifyPayload(payload),
      T: minifiedTxs,
      A: minifiedAccs,
      H: minifiedDebts,
      R: minifiedBills,
      E: minifiedSplits,
      _m: idMap // Include the map for reconstruction
    };

    const json = JSON.stringify(finalMinified);
    const sealed = { code: '' };
    const completed = await askPassphrase(encryptBackupRequest(async passphrase => {
      sealed.code = await encryptBackupCode(json, passphrase);
      return null;
    }));
    if (!completed) return;
    const finalCode = sealed.code;

    navigator.clipboard.writeText(finalCode).then(() => {
      showAlert(`Encrypted backup code copied (${(finalCode.length / 1024).toFixed(1)} KB).`, 'Success');
    }).catch(() => {
      navigator.clipboard.writeText(finalCode);
      showAlert('Data copied to clipboard.', 'Success');
    });
  };

  const handleClipboardImport = async (text: string) => {
    let input = text.trim();
    if (!input) return;
    const encrypted = isEncryptedBackupCode(input);
    if (encrypted) {
      const code = input;
      const opened = { text: '' };
      const completed = await askPassphrase(unlockBackupRequest(async passphrase => {
        try {
          opened.text = await decryptBackupCode(code, passphrase);
          return null;
        } catch (err) {
          return describeDecryptError(err);
        }
      }));
      if (!completed) return;
      input = `SV_ULTRA_${btoa(unescape(encodeURIComponent(opened.text)))}_END`;
    }

    setConfirmConfig({
      title: "Restore from Clipboard",
      message: "This will overwrite your current data with the backup code provided. Continue?",
      confirmLabel: "Restore",
      onConfirm: () => {
        try {
          let jsonToParse = '';

          // Check if it's our new protocol
          if (input.startsWith('SV_ULTRA_')) {
            const parts = input.split('_');
            const base64 = parts[2];
            const marker = parts[3];
            if (marker !== 'END') {
              showAlert('Backup code is incomplete. The _END marker is missing.', 'Integrity Error');
              return;
            }
            const json = decodeURIComponent(escape(atob(base64)));
            const ultra = JSON.parse(json);

            // Reconstruction pass
            const revMap = Object.fromEntries(Object.entries(ultra._m || {}).map(([k, v]) => [v, k]));
            const expandId = (tiny: any) => (typeof tiny === 'string' && revMap[tiny]) ? revMap[tiny] : tiny;
            const expandDate = (d: any) => {
              if (typeof d === 'string' && d.length === 6) {
                return `20${d.substring(0, 2)}-${d.substring(2, 4)}-${d.substring(4, 6)}`;
              }
              return d;
            };

            const expanded = expandPayload(ultra);
            expanded.transactions = (expanded.transactions || []).map((t: any) => {
              if (t.id) t.id = expandId(t.id);
              if (t.accountId) t.accountId = expandId(t.accountId);
              if (t.rewardUsedAccountId) t.rewardUsedAccountId = expandId(t.rewardUsedAccountId);
              // Each source of a multi-wallet split carries an account id and a leg id of its own,
              // and both were shortened on export. Missing either one leaves the split pointing at
              // accounts and legs that no longer exist under those ids.
              if (Array.isArray(t.rewardSplits)) {
                t.rewardSplits = t.rewardSplits.map((sp: any) => ({
                  ...sp,
                  accountId: sp.accountId ? expandId(sp.accountId) : sp.accountId,
                  legId: sp.legId ? expandId(sp.legId) : sp.legId,
                }));
              }
              if (Array.isArray(t.instantCashbacks)) {
                t.instantCashbacks = t.instantCashbacks.map((cb: { accountId?: string; legId?: string }) => ({
                  ...cb,
                  accountId: cb.accountId ? expandId(cb.accountId) : cb.accountId,
                  legId: cb.legId ? expandId(cb.legId) : cb.legId,
                }));
              }
              if (t.rewardEarnedAccountId) t.rewardEarnedAccountId = expandId(t.rewardEarnedAccountId);
              if (t.linkedTransactionIds) t.linkedTransactionIds = t.linkedTransactionIds.map(expandId);
              if (t.linkedTransactionId) t.linkedTransactionId = expandId(t.linkedTransactionId);
              if (t.paymentSourceAccountId) t.paymentSourceAccountId = expandId(t.paymentSourceAccountId);
              if (t.paidViaCardId) t.paidViaCardId = expandId(t.paidViaCardId);
              if (t.recurringBillId) t.recurringBillId = expandId(t.recurringBillId);
              if (t.date) t.date = expandDate(t.date);
              return t;
            });
            expanded.accounts = (expanded.accounts || []).map((a: any) => {
              if (a.id) a.id = expandId(a.id);
              if (a.cashbackDestinationAccountId) a.cashbackDestinationAccountId = expandId(a.cashbackDestinationAccountId);
              if (a.linkedBankAccountId) a.linkedBankAccountId = expandId(a.linkedBankAccountId);
              return a;
            });
            expanded.debts = (expanded.debts || []).map((d: any) => {
              if (d.id) d.id = expandId(d.id);
              if (d.transactions) {
                d.transactions = d.transactions.map((dt: any) => {
                  if (dt.id) dt.id = expandId(dt.id);
                  if (dt.linkedTxId) dt.linkedTxId = expandId(dt.linkedTxId);
                  if (dt.date) dt.date = expandDate(dt.date);
                  return dt;
                });
              }
              return d;
            });
            expanded.recurringBills = (expanded.recurringBills || []).map((b: any) => {
              if (b.id) b.id = expandId(b.id);
              if (b.accountId) b.accountId = expandId(b.accountId);
              // linkedSipAccountId is retired (mutual funds are no longer trackable as bills). Old
              // backups may still carry it; leave the tiny id un-expanded — the load migration in
              // FinanceContext drops the field (and the whole bill) anyway.
              return b;
            });
            expanded.splitEvents = (expanded.splitEvents || []).map((se: any) => {
              if (se.id) se.id = expandId(se.id);
              if (se.currentCycleId) se.currentCycleId = expandId(se.currentCycleId);
              if (se.cycles) {
                se.cycles = se.cycles.map((c: any) => {
                  if (c.id) c.id = expandId(c.id);
                  return c;
                });
              }
              return se;
            });
            delete (expanded as any)._m;
            jsonToParse = JSON.stringify(expanded);
          } else if (input.startsWith('SV_BKP_')) {
            const parts = input.split('_');
            const expectedLen = parseInt(parts[2]);
            const base64 = parts[3];
            const marker = parts[4];

            if (marker !== 'END' || base64.length !== expectedLen) {
              showAlert('Backup code is incomplete or corrupted. Make sure you copied the entire string including the _END at the end.', 'Integrity Error');
              return;
            }
            jsonToParse = decodeURIComponent(escape(atob(base64)));
            const minifiedObj = JSON.parse(jsonToParse);
            const expandedPayload = expandPayload(minifiedObj);
            jsonToParse = JSON.stringify(expandedPayload);
          } else {
            // Standard JSON or raw Base64 fallback
            if (!input.startsWith('{') && !input.startsWith('[')) {
              try { input = decodeURIComponent(escape(atob(input))); } catch { /* not base64 */ }
            }
            jsonToParse = input;
          }

          const parsed = JSON.parse(jsonToParse);
          const err = validateBackup(parsed);
          if (err) { showAlert(`Invalid backup: ${err}`, 'Import Failed'); return; }
          const { data: restored, lockDropped } = prepareRestore(parsed, encrypted);
          if (lockDropped) {
            setConfirmConfig(null);
            showAlertAsync(LOCK_DROPPED_MESSAGE, 'Before you restore').then(() => {
              localStorage.setItem('minimalist_finance_data_v1', JSON.stringify(restored));
              window.location.reload();
            });
            return;
          }
          localStorage.setItem('minimalist_finance_data_v1', JSON.stringify(restored));
          showAlert('Data imported successfully!', 'Success');
          setTimeout(() => window.location.reload(), 1500);
        } catch {
          showAlert('Import failed. Invalid data format.', 'Error');
        }
        setConfirmConfig(null);
      }
    });
  };

  const [clipboardText, setClipboardText] = useState('');

  /* Whether this device HAS a lock right now. Read from the saved user rather than the form, since
   * it decides what the form is even allowed to ask for. */
  const pinAlreadySet = !!(data.user?.pinHash || data.user?.pin);
  /** A new PIN typed and confirmed — the pending lock, before it is saved. */
  const pinPairEntered = profileForm.pin.length === 4 && profileForm.confirmPin.length === 4;

  const isEditingPin = profileForm.oldPin !== '' || profileForm.pin !== '' || profileForm.confirmPin !== '' || isOldPinVerified;
  /* THE CURRENT PIN IS ONLY DEMANDED WHEN THERE IS ONE.
   *
   * This used to require `isOldPinVerified || oldPin.length === 4` unconditionally, which no
   * PIN-less user could ever satisfy: the CURRENT PIN field is not rendered at all without a
   * `pinHash`, and isOldPinVerified is set only by biometric verification, which itself requires a
   * PIN. So `oldPin` stayed '' forever, isPinFormComplete stayed false, hasProfileChanges stayed
   * false, and the Save button never rendered — a first PIN could not be set from Settings at all.
   * You could type both fields and watch nothing happen.
   *
   * handleUpdateProfile was always right about this; it only compares an old PIN when pinHash or the
   * legacy pin exists. It was the button's visibility, not the save, that was wrong.
   *
   * This also reopens the one-way door on the recovery screen's "Use without a lock", which drops
   * the user to exactly this state on the promise that a PIN can be set again later. */
  const isPinFormComplete =
    (!isEditingPin) ||
    ((!pinAlreadySet || isOldPinVerified || profileForm.oldPin.length === 4) && pinPairEntered);

  const hasProfileChanges =
    isPinFormComplete && (
      profileForm.name !== (data.user?.name || '') ||
      profileForm.biometricsEnabled !== (data.user?.biometricsEnabled || false) ||
      (profileForm.pin !== '' && pinPairEntered)
    );

  let viewContent;

  if (activeView === 'categories') {
    viewContent = (
      <SubviewWrapper title="Categories" onBack={() => setActiveView('main')}>
        <div className="card card-static flex-col gap-4">
          <SettingsCardHeader icon={Tags} title="Transaction Categories" level="h3" size={20} marginBottom="0.5rem" />
          <p className="text-muted text-sm">Customize categorization for your spending tracking.</p>
          <div className="flex-col gap-2">
            {data.categories.map((c, idx) => (
              <div
                key={c}
                className="flex justify-between row-with-action align-center"
                draggable={!Capacitor.isNativePlatform()}
                onDragStart={() => setDraggedIdx(idx)}
                onDragOver={handleDragOver}
                onDrop={() => handleDrop(idx)}
                onDragEnd={() => setDraggedIdx(null)}
                style={{
                  padding: '0.75rem 1rem',
                  background: 'var(--bg-color)',
                  border: '1px solid var(--border-color)',
                  borderRadius: '8px',
                  cursor: 'move',
                  opacity: draggedIdx === idx ? 0.4 : 1,
                  transition: 'background 0.2s',
                  userSelect: 'none',
                  WebkitUserSelect: 'none',
                  width: '100%',
                  position: 'relative'
                }}
              >
                <div className="flex align-center gap-3" style={{ flex: 1 }}>
                  <div
                    style={{ padding: '0.5rem', margin: '-0.5rem', cursor: 'grab', display: 'flex', alignItems: 'center' }}
                    onTouchStart={e => handleTouchStart(idx, e)}
                    onTouchMove={e => handleTouchMove(idx, e)}
                    onContextMenu={e => e.preventDefault()}
                    onTouchEnd={() => {
                      if (reorderTimer.current) clearTimeout(reorderTimer.current);
                      setDraggedIdx(null);
                    }}
                    // touchcancel fires when the gesture is interrupted (app backgrounded /
                    // notification) — without it draggedIdx stays set and the no-scroll lock sticks.
                    onTouchCancel={() => {
                      if (reorderTimer.current) clearTimeout(reorderTimer.current);
                      setDraggedIdx(null);
                    }}
                  >
                    <GripVertical size={18} className="text-muted" />
                  </div>
                  <span className="text-sm font-bold">{c}</span>
                </div>
                <button className="btn btn-secondary" style={{ width: '30px', height: '30px', padding: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--danger)', minHeight: 'auto', boxShadow: '2px 2px 0 #000' }} onClick={() => handleRemove(c)} aria-label="Delete category">
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
          </div>
          <div className="flex gap-2" style={{ marginTop: '0.5rem' }}>
            <input className="input-field" style={{ flex: 1 }} value={newCat} onChange={e => setNewCat(e.target.value)} placeholder="New Category" onKeyDown={e => e.key === 'Enter' && handleAdd()} />
            <button className="btn btn-primary" style={{ minWidth: '54px', padding: '0.75rem' }} onClick={handleAdd} aria-label="Add Category"><Plus size={20} /></button>
          </div>
        </div>
      </SubviewWrapper>
    );
  } else if (activeView === 'accountTypes') {
    viewContent = (
      <SubviewWrapper title="Account Types" onBack={() => setActiveView('main')}>
        <div className="card flex-col gap-4">
          <SettingsCardHeader icon={Database} title="Custom Account Types" level="h3" size={20} marginBottom="0.5rem" />
          <p className="text-muted text-sm">Add your own account type labels to use while creating accounts, like wallet or prepaid card.</p>
          <div className="flex-col gap-2">
            {(data.customAccountTypes || []).length === 0 ? (
              <div className="text-sm text-muted" style={{ padding: '0.75rem 0' }}>No custom account types yet.</div>
            ) : (
              (data.customAccountTypes || []).map(type => (
                <div
                  key={type}
                  className="flex justify-between row-with-action align-center"
                  style={{
                    padding: '0.75rem 1rem',
                    background: 'var(--bg-color)',
                    border: '1px solid var(--border-color)',
                    borderRadius: '8px'
                  }}
                >
                  <div className="flex align-center gap-3">
                    <span style={{ fontSize: '1rem' }}>💼</span>
                    <span className="text-sm font-bold">{type}</span>
                  </div>
                  <button className="btn btn-secondary" style={{ width: '30px', height: '30px', padding: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--danger)', minHeight: 'auto', boxShadow: '2px 2px 0 #000' }} onClick={() => handleRemoveAccountType(type)} aria-label="Delete account type">
                    <Trash2 size={14} />
                  </button>
                </div>
              ))
            )}
          </div>
          <div className="flex gap-2" style={{ marginTop: '0.5rem' }}>
            <input className="input-field" style={{ flex: 1 }} value={newAccountType} onChange={e => setNewAccountType(e.target.value)} placeholder="New Account Type" onKeyDown={e => e.key === 'Enter' && handleAddAccountType()} />
            <button className="btn btn-primary" style={{ minWidth: '54px', padding: '0.75rem' }} onClick={handleAddAccountType} aria-label="Add Account Type"><Plus size={20} /></button>
          </div>
        </div>
      </SubviewWrapper>
    );
  } else if (activeView === 'tags') {
    const activeTagsList = data.tags || [];
    const eventTagsList = data.eventTags || [];

    const renderTagRow = (tag: string, type: 'active' | 'event') => (
      <div
        key={tag}
        className="flex justify-between align-center gap-3"
        style={{ padding: '0.65rem 0.85rem', background: 'var(--bg-color)', border: '1px solid var(--border-color)', borderRadius: '8px', flexWrap: 'nowrap' }}
      >
        {editingTag === tag ? (
          <>
            <input
              className="input-field"
              style={{ flex: 1, minWidth: 0, fontSize: '0.85rem', padding: '0.4rem 0.6rem' }}
              value={editTagValue}
              autoFocus
              onChange={e => setEditTagValue(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter') handleRenameTag(tag);
                if (e.key === 'Escape') { setEditingTag(null); setEditTagValue(''); }
              }}
              placeholder="Tag name"
            />
            <div className="flex align-center gap-2" style={{ flexShrink: 0 }}>
              <button className="btn btn-secondary" style={{ width: '30px', height: '30px', padding: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--accent)', minHeight: 'auto', boxShadow: '2px 2px 0 #000' }} onClick={() => handleRenameTag(tag)} aria-label="Save tag">
                <Check size={14} />
              </button>
              <button className="btn btn-secondary" style={{ width: '30px', height: '30px', padding: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-muted)', minHeight: 'auto', boxShadow: '2px 2px 0 #000' }} onClick={() => { setEditingTag(null); setEditTagValue(''); }} aria-label="Cancel edit">
                <CloseIcon size={14} />
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="flex align-center gap-2" style={{ minWidth: 0, flex: 1 }}>
              <span className="tag-pill" style={{ fontSize: '0.75rem', padding: '0.2rem 0.5rem', display: 'block', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>#{tag}</span>
            </div>
            <div className="flex align-center gap-3" style={{ flexShrink: 0, gap: '0.6rem' }}>
              <button
                type="button"
                className="btn btn-secondary"
                style={{ width: '32px', height: '32px', padding: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--accent)', background: 'var(--bg-hover)', minHeight: 'auto', boxShadow: '2px 2px 0 #000', borderRadius: '6px' }}
                onClick={() => handleMoveTag(tag, type)}
                title={type === 'active' ? "Move to Event Tags" : "Move to Active Tags"}
                aria-label={type === 'active' ? "Move to Event Tags" : "Move to Active Tags"}
              >
                <ArrowUpDown size={14} />
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                style={{ width: '32px', height: '32px', padding: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-muted)', background: 'var(--bg-hover)', minHeight: 'auto', boxShadow: '2px 2px 0 #000', borderRadius: '6px' }}
                onClick={() => startEditTag(tag)}
                aria-label="Edit tag"
                title="Edit tag"
              >
                <Pencil size={14} />
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                style={{ width: '32px', height: '32px', padding: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--danger)', background: 'var(--bg-hover)', minHeight: 'auto', boxShadow: '2px 2px 0 #000', borderRadius: '6px' }}
                onClick={() => handleRemoveTag(tag)}
                aria-label="Delete tag"
                title="Delete tag"
              >
                <Trash2 size={14} />
              </button>
            </div>
          </>
        )}
      </div>
    );

    viewContent = (
      <SubviewWrapper title="Tags" onBack={() => setActiveView('main')}>
        <div className="flex-col gap-4">
          <div className="card flex-col gap-4">
            <div>
              <SettingsCardHeader icon={Hash} title="Active Tags" level="h3" size={20} marginBottom="0.25rem" />
              <p className="text-muted text-xs" style={{ margin: 0 }}>Regular tags shown by default in tag picker dropdowns.</p>
            </div>

            <div className="flex-col gap-2">
              {activeTagsList.length === 0 ? (
                <div className="text-xs text-muted" style={{ padding: '0.5rem 0' }}>No active tags.</div>
              ) : (
                activeTagsList.map(tag => renderTagRow(tag, 'active'))
              )}
            </div>
          </div>

          <div className="card flex-col gap-4">
            <div>
              <SettingsCardHeader icon={Hash} title="Event / One-off Tags" level="h3" size={20} marginBottom="0.25rem" />
              <p className="text-muted text-xs" style={{ margin: 0 }}>Hidden from dropdowns by default to prevent clutter, but searchable when typing.</p>
            </div>

            <div className="flex-col gap-2">
              {eventTagsList.length === 0 ? (
                <div className="text-xs text-muted" style={{ padding: '0.5rem 0' }}>No event tags yet.</div>
              ) : (
                eventTagsList.map(tag => renderTagRow(tag, 'event'))
              )}
            </div>
          </div>

          <div className="card flex-col gap-3">
            <span className="text-xs font-bold text-muted uppercase">Create New Tag</span>
            <div className="flex align-center gap-2" style={{ marginBottom: '0.25rem' }}>
              <button
                type="button"
                className={`btn text-xs ${newTagTargetType === 'active' ? 'btn-primary' : 'btn-secondary'}`}
                style={{ flex: 1, height: '34px', padding: '0 0.5rem', fontSize: '0.75rem', border: '1.5px solid #000', boxShadow: '2px 2px 0 #000' }}
                onClick={() => setNewTagTargetType('active')}
              >
                Active Tag
              </button>
              <button
                type="button"
                className={`btn text-xs ${newTagTargetType === 'event' ? 'btn-primary' : 'btn-secondary'}`}
                style={{ flex: 1, height: '34px', padding: '0 0.5rem', fontSize: '0.75rem', border: '1.5px solid #000', boxShadow: '2px 2px 0 #000' }}
                onClick={() => setNewTagTargetType('event')}
              >
                Event Tag
              </button>
            </div>
            <div className="flex align-center" style={{ gap: '0.35rem' }}>
              <input
                className="input-field"
                style={{ flex: 1, height: '42px', padding: '0 0.85rem', fontSize: '0.85rem' }}
                value={newTagEntry}
                onChange={e => { setNewTagEntry(e.target.value); if (tagHint) setTagHint(''); }}
                placeholder={`New ${newTagTargetType === 'active' ? 'active' : 'event'} tag`}
                onKeyDown={e => e.key === 'Enter' && handleAddTag()}
              />
              <button className="btn btn-primary flex align-center justify-center" style={{ width: '42px', height: '42px', padding: 0, borderRadius: '6px', flexShrink: 0 }} onClick={handleAddTag} aria-label="Add Tag"><Plus size={18} /></button>
            </div>
            {tagHint && <span className="text-xs text-danger" style={{ marginTop: '-0.25rem' }}>{tagHint}</span>}
          </div>
        </div>
      </SubviewWrapper>
    );
  } else if (activeView === 'theme') {
    viewContent = (
      <SubviewWrapper title="Theme Settings" onBack={() => setActiveView('main')}>
        <div className="flex-col gap-6">
          <div className="card flex-col gap-4">
            <SettingsCardHeader icon={Moon} title="Appearance" />
            <p className="text-muted text-sm">choose how spendvault looks on your device.</p>

            <div className="flex-col gap-3">
              <div
                className="flex justify-between row-with-action align-center"
                onClick={() => setTheme('dark')}
                style={{
                  padding: '1rem', background: data.theme === 'dark' ? 'var(--bg-hover)' : 'var(--bg-color)',
                  borderRadius: '12px', border: `1px solid ${data.theme === 'dark' ? 'var(--accent)' : 'var(--border-color)'}`,
                  cursor: 'pointer', transition: '0.2s'
                }}
              >
                <div className="flex align-center gap-3">
                  <Moon size={20} className={data.theme === 'dark' ? "text-accent" : "text-muted"} />
                  <div className="flex-col">
                    <span style={{ fontSize: '1rem', fontWeight: 600 }}>Dark Slate</span>
                    <span className="text-xs text-muted">Premium night experience</span>
                  </div>
                </div>
                {data.theme === 'dark' && <Check size={20} className="text-accent" />}
              </div>

              <div
                className="flex justify-between row-with-action align-center"
                onClick={() => setTheme('light')}
                style={{
                  padding: '1rem', background: data.theme === 'light' ? 'var(--bg-hover)' : 'var(--bg-color)',
                  borderRadius: '12px', border: `1px solid ${data.theme === 'light' ? 'var(--accent)' : 'var(--border-color)'}`,
                  cursor: 'pointer', transition: '0.2s'
                }}
              >
                <div className="flex align-center gap-3">
                  <Sun size={20} className={data.theme === 'light' ? "text-accent" : "text-muted"} />
                  <div className="flex-col">
                    <span style={{ fontSize: '1rem', fontWeight: 600 }}>Light Mist</span>
                    <span className="text-xs text-muted">Crisp and clean design</span>
                  </div>
                </div>
                {data.theme === 'light' && <Check size={20} className="text-accent" />}
              </div>
            </div>
          </div>

          <div className="card flex-col gap-2" style={{ background: 'var(--accent)', color: '#fff', border: 'none' }}>
            <div className="flex align-center" style={{ gap: '0.75rem' }}>
              <Info size={18} />
              <span className="font-bold">Pro Tip</span>
            </div>
            <p className="text-xs" style={{ opacity: 0.9 }}>Light mode is optimized for daylight usage and high-contrast accessibility.</p>
          </div>
        </div>
      </SubviewWrapper>
    );
  } else if (activeView === 'export') {
    viewContent = (
      <SubviewWrapper title="Export Data" onBack={() => { setActiveView('main'); setExportStatus(null); }}>
        <div className="flex-col gap-4">

          {/* Primary: Download file */}
          <div className="card flex-col gap-4">
            <SettingsCardHeader icon={Download} title="Download Backup File" />
            {/* Documents, not Downloads: exportBackup writes to Directory.Documents, and the
                success alert has always said so. The two labels here were the odd ones out. */}
            <p className="text-muted text-sm">Saves an encrypted <code>.json</code> file to your device's Documents folder. You choose a passphrase each time, and need it to restore.</p>

            {exportStatus ? (
              <div className="flex-col gap-3">
                <div style={{ padding: '1rem', background: 'var(--bg-color)', borderRadius: '12px', border: '1px solid var(--success)' }}>
                  <div className="flex align-center gap-2" style={{ marginBottom: '0.4rem' }}>
                    <Check size={16} className="text-success" />
                    <span className="font-bold text-sm" style={{ color: 'var(--success)' }}>
                      {exportStatus.mode === 'saved' ? 'Backup saved!' : 'Backup shared!'}
                    </span>
                  </div>
                  <span className="text-xs text-muted" style={{ fontFamily: 'monospace' }}>{exportStatus.fileName}</span>
                  <span className="text-xs text-muted" style={{ display: 'block', marginTop: '0.2rem' }}>{exportStatus.sizeKb} KB</span>
                  {/* Sharing leaves nothing on the device, so say where it did go: whether a file
                      exists now is up to the app that was picked, and claiming a saved backup here
                      is how someone ends up with no backup at all. */}
                  {exportStatus.mode === 'shared' && (
                    <span className="text-xs text-muted" style={{ display: 'block', marginTop: '0.5rem' }}>
                      {exportStatus.fellBackToShare
                        ? 'Saving to Documents failed, so this was shared instead. Nothing was saved to this device.'
                        : 'Sent to the app you chose. Nothing was saved to this device.'}
                    </span>
                  )}
                </div>
                {/* Each state offers the action NOT just taken — sharing after a save, saving after
                    a share — instead of repeating the one that already happened. */}
                {exportStatus.mode === 'saved' ? (
                  <button className="btn btn-secondary flex align-center justify-center" style={{ padding: '0.9rem' }} onClick={() => exportBackup(true)}>
                    <Share2 size={18} style={backupActionIconStyle} /> <span>Share File</span>
                  </button>
                ) : (
                  <button className="btn btn-secondary flex align-center justify-center" style={{ padding: '0.9rem' }} onClick={() => exportBackup(false)}>
                    <Download size={18} style={backupActionIconStyle} /> <span>Save to Device</span>
                  </button>
                )}
                <button className="btn btn-secondary flex align-center justify-center gap-2" style={{ padding: '0.9rem' }} onClick={() => setExportStatus(null)}>
                  Export Again
                </button>
              </div>
            ) : (
              <div className="flex-col gap-3">
                <button className="btn btn-primary w-100 flex align-center justify-center" style={{ padding: '0.9rem 1.5rem', minHeight: '48px' }} onClick={() => exportBackup(false)}>
                  <Download size={18} style={backupActionIconStyle} /> <span>Save to Documents</span>
                </button>
                <button className="btn btn-secondary w-100 flex align-center justify-center" style={{ padding: '0.9rem 1.5rem', minHeight: '48px' }} onClick={() => exportBackup(true)}>
                  <Share2 size={18} style={backupActionIconStyle} /> <span>Share Directly</span>
                </button>
              </div>
            )}
          </div>

          {/* Advanced: Clipboard fallback */}
          <div ref={advancedSectionRef} className="card flex-col gap-3">
            <button
              className="flex justify-between row-with-action align-center w-100"
              style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', padding: 0 }}
              onClick={() => {
                const willShow = !showExportAdvanced;
                setShowExportAdvanced(willShow);
                if (willShow) {
                  setTimeout(() => {
                    advancedSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                  }, 100);
                }
              }}
            >
              <span className="text-xs font-bold uppercase" style={{ letterSpacing: '1px' }}>Alternative: Copy Backup Code</span>
              <ChevronDown size={16} style={{ transform: showExportAdvanced ? 'rotate(180deg)' : 'none', transition: '0.2s' }} />
            </button>
            {showExportAdvanced && (
              <div className="flex-col gap-2">
                <p className="text-xs text-muted">Copies an encrypted backup code to the clipboard. Use it only if saving a file doesn't work.</p>
                <button className="btn btn-secondary w-100 flex align-center justify-center" style={{ padding: '0.9rem 1.5rem', minHeight: '48px' }} onClick={handleCopyBackup}>
                  <Clipboard size={18} style={backupActionIconStyle} /> <span>Copy to Clipboard</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </SubviewWrapper>
    );
  } else if (activeView === 'import') {
    viewContent = (
      <SubviewWrapper title="Import Data" onBack={() => { setActiveView('main'); setImportPreview(null); setImportError(null); }}>
        <div className="flex-col gap-4">

          {/* Primary: File picker */}
          <div className="card flex-col gap-4">
            <SettingsCardHeader icon={Upload} title="Restore from File" />
            <p className="text-muted text-sm">Select the <code>.json</code> backup file from your device to preview and restore your data.</p>
            <p className="text-xs text-danger font-bold flex align-center" style={{ gap: '0.5rem' }}>
              <AlertTriangle size={14} /> This will replace all current data on this device.
            </p>

            <input
              ref={importFileRef}
              type="file"
              accept="*/*"
              style={{ display: 'none' }}
              onChange={handleFileImportPick}
            />

            {importError && (
              <div style={{ padding: '0.75rem 1rem', background: 'rgba(239,68,68,0.1)', borderRadius: '10px', border: '1px solid #ef4444' }}>
                <span className="text-xs font-bold" style={{ color: '#ef4444' }}>⚠ {importError}</span>
              </div>
            )}

            {importPreview ? (
              <div className="flex-col gap-3">
                <div style={{ padding: '1rem', background: 'var(--bg-color)', borderRadius: '12px', border: '1px solid var(--border-color)' }}>
                  <span className="text-xs font-bold uppercase text-muted" style={{ letterSpacing: '1px', display: 'block', marginBottom: '0.75rem' }}>Backup Preview</span>
                  <div className="flex-col gap-2">
                    <div className="flex justify-between text-sm">
                      <span className="text-muted">Transactions</span>
                      <span className="font-bold">{importPreview.txCount}</span>
                    </div>
                    <div className="flex justify-between text-sm">
                      <span className="text-muted">Accounts</span>
                      <span className="font-bold">{importPreview.accountCount}</span>
                    </div>
                    <div className="flex justify-between text-sm">
                      <span className="text-muted">File Size</span>
                      <span className="font-bold">{importPreview.sizeKb} KB</span>
                    </div>
                    <div className="flex justify-between text-sm">
                      <span className="text-muted">Encrypted</span>
                      <span className="font-bold">{importPreview.encrypted ? 'Yes' : 'No'}</span>
                    </div>
                  </div>
                  {!importPreview.encrypted && (
                    <span className="text-xs text-muted" style={{ display: 'block', marginTop: '0.75rem' }}>
                      Not encrypted, so the app lock won't be restored. You can set a new PIN afterwards.
                    </span>
                  )}
                </div>
                <button className="btn btn-primary w-100 flex align-center justify-center" style={{ padding: '0.9rem 1.5rem', minHeight: '48px', background: 'var(--success)' }} onClick={confirmImport}>
                  <Check size={18} style={backupActionIconStyle} /> <span>Restore This Backup</span>
                </button>
                <button className="btn btn-secondary w-100 flex align-center justify-center" style={{ padding: '0.9rem 1.5rem', minHeight: '48px' }} onClick={() => { setImportPreview(null); setImportError(null); }}>
                  Choose Different File
                </button>
              </div>
            ) : (
              <button className="btn btn-primary w-100 flex align-center justify-center" style={{ padding: '0.9rem 1.5rem', minHeight: '48px' }} onClick={() => importFileRef.current?.click()}>
                <Upload size={18} style={backupActionIconStyle} /> <span>Choose Backup File</span>
              </button>
            )}
          </div>

          {/* Advanced: Clipboard paste fallback */}
          <div className="card flex-col gap-3">
            <button
              className="flex justify-between row-with-action align-center w-100"
              style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', padding: 0 }}
              onClick={() => setShowImportAdvanced(v => !v)}
            >
              <span className="text-xs font-bold uppercase" style={{ letterSpacing: '1px' }}>Alternative: Paste Backup Code</span>
              <ChevronDown size={16} style={{ transform: showImportAdvanced ? 'rotate(180deg)' : 'none', transition: '0.2s' }} />
            </button>
            {showImportAdvanced && (
              <div className="flex-col gap-2">
                <p className="text-xs text-muted">Paste the encrypted backup code (it starts with SV_ENC_) if you don't have a file.</p>
                <textarea
                  className="input-field text-xs"
                  style={{ minHeight: '140px', fontFamily: 'monospace', fontSize: '11px', background: 'var(--bg-color)', color: 'var(--text-primary)', padding: '0.75rem' }}
                  placeholder="Paste backup code here..."
                  value={clipboardText}
                  onChange={e => setClipboardText(e.target.value)}
                />
                <button
                  className="btn btn-secondary w-100 flex align-center justify-center"
                  style={{ padding: '0.9rem 1.5rem', minHeight: '48px' }}
                  onClick={() => handleClipboardImport(clipboardText)}
                  disabled={!clipboardText.trim()}
                >
                  Restore from Code
                </button>
              </div>
            )}
          </div>
        </div>
      </SubviewWrapper>
    );
  } else if (activeView === 'clear') {
    viewContent = (
      <SubviewWrapper title="clear" onBack={() => setActiveView('main')}>
        <div className="card flex-col gap-6" style={{ border: '1px solid #ef4444' }}>
          <SettingsCardHeader icon={AlertTriangle} title="wipe data" level="h3" danger size={24} />
          <button className="btn btn-danger" style={{ background: '#ef4444', color: '#fff', textTransform: 'lowercase' }} onClick={() => {
            setConfirmConfig({
              title: "Delete Everything?",
              message: "Final warning: This will permanently wipe ALL your accounts, transactions, and settings. This cannot be undone.",
              confirmLabel: "Delete Forever",
              onConfirm: () => {
                clearAllData();
                setConfirmConfig(null);
                setActiveView('main');
              }
            });
          }}>delete forever</button>
        </div>
      </SubviewWrapper>
    );
  } else if (activeView === 'help') {
    viewContent = (
      <SubviewWrapper title="help" onBack={() => setActiveView('main')}>
        <div className="card flex-col gap-6">
          <p className="text-sm text-muted">spendvault is a private finance tracker. your data is stored locally on this device.</p>
          <div className="flex-col gap-2">
            <span className="text-xs text-muted font-bold uppercase">support contact</span>
            <a href={`mailto:${SUPPORT_EMAIL}`} className="btn btn-secondary flex align-center justify-center gap-2" style={{ textDecoration: 'none' }}>
              <Mail size={16} /> <span>{SUPPORT_EMAIL}</span>
            </a>
          </div>
          <div className="flex-col gap-2">
            <span className="text-xs text-muted font-bold uppercase">privacy</span>
            <a href={PRIVACY_POLICY_URL} target="_blank" rel="noopener noreferrer" className="btn btn-secondary flex align-center justify-center gap-2" style={{ textDecoration: 'none' }}>
              <ShieldAlert size={16} /> <span>Privacy Policy</span>
            </a>
          </div>
        </div>
      </SubviewWrapper>
    );
  } else if (activeView === 'about') {
    viewContent = (
      <SubviewWrapper title="about" onBack={() => setActiveView('main')}>
        <div className="card flex-col align-center gap-6 text-center">
          <div className="flex-col align-center gap-3">
            <div
              className="logo-container"
              style={{ cursor: 'pointer', transition: 'transform 0.2s' }}
              onClick={() => showAlert(`SpendVault ${APP_VERSION}\nRunning on ${Capacitor.getPlatform()}`, 'App Information')}
              onPointerDown={(e) => e.currentTarget.style.transform = 'scale(0.92)'}
              onPointerUp={(e) => e.currentTarget.style.transform = 'scale(1)'}
            >
              <TransparentLogo src="/logo.png" style={{ width: '80px', height: '80px', borderRadius: '50%', boxShadow: '0 4px 12px rgba(0,0,0,0.1)' }} />
            </div>
            <div className="flex-col">
              <h3 style={{ margin: 0, fontSize: '1.5rem', letterSpacing: '-0.5px' }}>spendvault</h3>
              <span className="text-accent font-bold text-xs uppercase" style={{ letterSpacing: '2px' }}>Personal Finance Oracle</span>
              <span className="text-muted text-xs" style={{ marginTop: '4px' }}>Build {APP_VERSION} (Stable)</span>
            </div>
            {canSelfUpdate && (
              <button className="btn btn-secondary" style={{ fontSize: '0.75rem', padding: '0.5rem 0.9rem' }} onClick={requestUpdateCheck}>
                Check for updates
              </button>
            )}
          </div>

          <div className="flex-col gap-4 w-100" style={{ textAlign: 'left', marginTop: '1rem', borderTop: '1px solid var(--border-color)', paddingTop: '1.5rem' }}>
            <span className="text-xs text-muted font-bold uppercase" style={{ letterSpacing: '1px' }}>Technical Infrastructure</span>
            <div className="grid" style={{ gridTemplateColumns: 'repeat(2, 1fr)', gap: '0.75rem' }}>
              <div className="flex align-center gap-3 text-sm" style={{ padding: '0.6rem', background: 'var(--bg-hover)', borderRadius: '8px' }}>
                <span style={{ opacity: 0.7, fontSize: '1.1rem' }}>⚛️</span> React 18
              </div>
              <div className="flex align-center gap-3 text-sm" style={{ padding: '0.6rem', background: 'var(--bg-hover)', borderRadius: '8px' }}>
                <span style={{ opacity: 0.7, fontSize: '1.1rem' }}>📂</span> TypeScript
              </div>
              <div className="flex align-center gap-3 text-sm" style={{ padding: '0.6rem', background: 'var(--bg-hover)', borderRadius: '8px' }}>
                <span style={{ opacity: 0.7, fontSize: '1.1rem' }}>⚡</span> Capacitor
              </div>
              <div className="flex align-center gap-3 text-sm" style={{ padding: '0.6rem', background: 'var(--bg-hover)', borderRadius: '8px' }}>
                <span style={{ opacity: 0.7, fontSize: '1.1rem' }}>🎨</span> Lucide Icons
              </div>
              <div className="flex align-center gap-3 text-sm" style={{ padding: '0.6rem', background: 'var(--bg-hover)', borderRadius: '8px' }}>
                <span style={{ opacity: 0.7, fontSize: '1.1rem' }}>📊</span> Recharts
              </div>
              <div className="flex align-center gap-3 text-sm" style={{ padding: '0.6rem', background: 'var(--bg-hover)', borderRadius: '8px' }}>
                <span style={{ opacity: 0.7, fontSize: '1.1rem' }}>📦</span> Context API
              </div>
            </div>
          </div>



          <div className="flex-col gap-2 w-100" style={{ textAlign: 'left', marginTop: '0.5rem' }}>
            <span className="text-xs text-muted font-bold uppercase" style={{ letterSpacing: '1px' }}>Developer</span>
            <a
              href={`mailto:${SUPPORT_EMAIL}`}
              className="flex justify-between row-with-action align-center"
              style={{
                padding: '0.75rem',
                background: 'var(--bg-hover)',
                borderRadius: '10px',
                border: '1px solid var(--border-color)',
                textDecoration: 'none',
                color: 'inherit',
                cursor: 'pointer',
                transition: '0.2s'
              }}
              onPointerDown={(e) => e.currentTarget.style.transform = 'scale(0.98)'}
              onPointerUp={(e) => e.currentTarget.style.transform = 'scale(1)'}
            >
              <span style={{ fontWeight: 600 }}>Tribhuvan Komarla</span>
              <Mail size={16} className="text-accent" />
            </a>
          </div>

          <p className="text-xs text-muted" style={{ marginTop: '1rem', fontStyle: 'italic', opacity: 0.6 }}>
            "Control your capital, secure your future."
          </p>
        </div>
      </SubviewWrapper>
    );
  } else if (activeView === 'profile') {
    if (setupStep === 'recovery') {
      viewContent = (
        <SubviewWrapper title="recovery key" onBack={() => setSetupStep('form')}>
          <div className="card flex-col gap-4 text-center">
            <AlertTriangle size={32} className="text-accent" style={{ margin: '0 auto' }} />
            <h2 style={{ margin: 0, textTransform: 'lowercase' }}>save recovery key</h2>
            <p className="text-muted text-sm">crucial for data recovery if you forget your pin.</p>
            <div style={{ padding: '1.5rem', background: 'var(--bg-color)', borderRadius: '12px', border: '2px dashed var(--accent)', fontSize: '1.2rem', fontWeight: 800, color: 'var(--accent)' }}>
              {generatedKey}
            </div>
            <button className="btn btn-secondary" onClick={() => { navigator.clipboard.writeText(generatedKey); showAlert("Recovery Key copied to clipboard!", "Success"); }}>copy key</button>
            <label className="flex align-center gap-3 cursor-pointer">
              <input type="checkbox" checked={hasConfirmedKey} onChange={e => setHasConfirmedKey(e.target.checked)} />
              <span className="text-sm">I have saved my key</span>
            </label>
            <button className="btn btn-primary" onClick={finalizeSetupWithKey} disabled={!hasConfirmedKey}>Complete Setup</button>
          </div>
        </SubviewWrapper>
      );
    } else {
      viewContent = (
        <SubviewWrapper title="User Details" onBack={() => setActiveView('main')}>
          <div className="flex-col gap-6">
            <div className="card flex-col align-center gap-4" style={{ padding: '1rem 0' }}>
              <div
                style={{ position: 'relative', cursor: 'pointer' }}
                onClick={() => {
                  if (data.user?.profileImage) {
                    setIsActionSheetOpen(true);
                  } else {
                    fileInputRef.current?.click();
                  }
                }}
              >
                <ProfileAvatar size={100} />
                <input
                  type="file"
                  ref={fileInputRef}
                  style={{ display: 'none' }}
                  accept="image/*"
                  onChange={handleImageUpload}
                />
              </div>
              <div className="text-center">
                <h3 style={{ margin: 0 }}>{data.user?.name}</h3>
                <p className="text-xs text-muted" style={{ marginTop: '0.25rem' }}>
                  {data.user?.profileImage ? 'Tap to manage photo' : 'Tap to set photo'}
                </p>
              </div>
            </div>

            <div className="card flex-col gap-4">
              <SettingsCardHeader icon={UserIcon} title="Profile" />
              <div className="flex-col gap-1">
                <span className="text-xs text-muted font-bold">FULL NAME</span>
                <input className="input-field" value={profileForm.name} onChange={e => setProfileForm(prev => ({ ...prev, name: e.target.value }))} placeholder="Full Name" />
              </div>
            </div>

            <div className="card flex-col gap-4">
              <SettingsCardHeader icon={Fingerprint} title="Security" />
              <div className="flex-col gap-3">
                {(data.user?.pinHash || data.user?.pin) && (
                  <div className="flex-col gap-1">
                    <span className="text-xs text-muted font-bold">CURRENT PIN</span>
                    <div className="flex gap-2 align-center">
                      <div style={{ position: 'relative', flex: 1, display: 'flex', alignItems: 'center' }}>
                        <input
                          ref={oldPinInputRef}
                          type={showOldPin ? "text" : "password"}
                          maxLength={4}
                          className={`input-field ${isOldPinVerified ? 'border-success' : ''}`}
                          style={{ flex: 1, paddingRight: '2.5rem' }}
                          value={isOldPinVerified ? '••••' : profileForm.oldPin}
                          onChange={e => setProfileForm(prev => ({ ...prev, oldPin: e.target.value.replace(/\D/g, '') }))}
                          placeholder={isOldPinVerified ? "VERIFIED" : "••••"}
                          disabled={isOldPinVerified}
                        />
                        {!isOldPinVerified && profileForm.oldPin && (
                          <button
                            type="button"
                            onClick={() => setShowOldPin(!showOldPin)}
                            style={{
                              position: 'absolute',
                              right: '10px',
                              background: 'none',
                              border: 'none',
                              color: 'var(--text-secondary)',
                              cursor: 'pointer',
                              display: 'flex',
                              alignItems: 'center',
                              padding: '0.25rem'
                            }}
                          >
                            <span style={{ fontSize: '1rem', lineHeight: 1 }}>{showOldPin ? '🙈' : '👁️'}</span>
                          </button>
                        )}
                      </div>
                      {data.user?.biometricsEnabled && (
                        <button
                          onClick={() => handleBiometricVerify()}
                          className={`btn ${isOldPinVerified ? 'btn-primary' : 'btn-secondary'}`}
                          style={{ padding: '0.75rem', borderRadius: '12px', minWidth: '54px' }}
                          title={isOldPinVerified ? "Reset / Cancel Verification" : "Verify with Biometrics"}
                        >
                          {isOldPinVerified ? <RotateCcw size={20} /> : <Fingerprint size={20} />}
                        </button>
                      )}
                    </div>
                    {isOldPinVerified && <span className="text-xs text-success font-bold" style={{ marginTop: '0.2rem' }}>AUTHORIZED VIA BIOMETRICS</span>}
                  </div>
                )}
                <div className="flex-col gap-1">
                  <span className="text-xs text-muted font-bold">{(data.user?.pinHash || data.user?.pin) ? 'CHANGE PIN' : 'SET PIN'}</span>
                  <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                    <input
                      type={showPin ? "text" : "password"}
                      maxLength={4}
                      className="input-field"
                      style={{ flex: 1, paddingRight: '2.5rem' }}
                      value={profileForm.pin}
                      onChange={e => setProfileForm(prev => ({ ...prev, pin: e.target.value.replace(/\D/g, '') }))}
                      placeholder="••••"
                    />
                    {profileForm.pin && (
                      <button
                        type="button"
                        onClick={() => setShowPin(!showPin)}
                        style={{
                          position: 'absolute',
                          right: '10px',
                          background: 'none',
                          border: 'none',
                          color: 'var(--text-secondary)',
                          cursor: 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                          padding: '0.25rem'
                        }}
                      >
                        <span style={{ fontSize: '1rem', lineHeight: 1 }}>{showPin ? '🙈' : '👁️'}</span>
                      </button>
                    )}
                  </div>
                </div>
                {profileForm.pin && (
                  <div className="flex-col gap-1">
                    <span className="text-xs text-muted font-bold">CONFIRM PIN</span>
                    <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                      <input
                        type={showConfirmPin ? "text" : "password"}
                        maxLength={4}
                        className="input-field"
                        style={{ flex: 1, paddingRight: '2.5rem' }}
                        value={profileForm.confirmPin}
                        onChange={e => setProfileForm(prev => ({ ...prev, confirmPin: e.target.value.replace(/\D/g, '') }))}
                        placeholder="••••"
                      />
                      {profileForm.confirmPin && (
                        <button
                          type="button"
                          onClick={() => setShowConfirmPin(!showConfirmPin)}
                          style={{
                            position: 'absolute',
                            right: '10px',
                            background: 'none',
                            border: 'none',
                            color: 'var(--text-secondary)',
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            padding: '0.25rem'
                          }}
                        >
                          <span style={{ fontSize: '1rem', lineHeight: 1 }}>{showConfirmPin ? '🙈' : '👁️'}</span>
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {/* Biometric unlock requires a PIN as fallback — gated on a PIN existing. */}
                {(() => {
                  /* Live against the PIN BEING TYPED as well as the saved one, so a first PIN and
                     biometrics can be turned on in the same Save. Reading only the saved user left
                     the toggle greyed out through the whole of first-time setup, and the flow ends
                     by bouncing to the lock screen — so enabling it meant unlocking and walking back
                     into Settings a second time. finalizeSetupWithKey already persists the flag; the
                     only thing missing was permission to flip it. */
                  const pinExists = pinAlreadySet || pinPairEntered;
                  return (
                    <div className="flex justify-between row-with-action align-center" style={{ marginTop: '0.5rem', padding: '0.75rem', background: 'var(--bg-color)', borderRadius: '8px', border: '1px solid var(--border-color)', opacity: pinExists ? 1 : 0.55 }}>
                      <div className="flex align-center gap-3">
                        <Fingerprint size={20} className={profileForm.biometricsEnabled ? "text-success" : "text-muted"} />
                        <div className="flex-col">
                          <span style={{ fontSize: '0.9rem', fontWeight: 600 }}>Biometric Unlock</span>
                          <span className="text-xs text-muted">{pinExists ? 'FaceID / Fingerprint' : 'Set a PIN first to enable'}</span>
                        </div>
                      </div>
                      <button
                        onClick={() => {
                          if (!pinExists) {
                            showAlert("Set a PIN first — biometric unlock needs a PIN as a fallback.", "PIN Required");
                            return;
                          }
                          setProfileForm(prev => ({ ...prev, biometricsEnabled: !prev.biometricsEnabled }));
                        }}
                        style={{
                          width: '44px', height: '24px', borderRadius: '12px',
                          background: profileForm.biometricsEnabled ? 'var(--accent)' : 'var(--border-color)',
                          position: 'relative', transition: '0.3s',
                          cursor: pinExists ? 'pointer' : 'not-allowed'
                        }}
                      >
                        <div style={{
                          position: 'absolute', top: '2px',
                          left: profileForm.biometricsEnabled ? '22px' : '2px',
                          width: '20px', height: '20px', borderRadius: '50%',
                          background: '#fff', transition: '0.3s'
                        }} />
                      </button>
                    </div>
                  );
                })()}
              </div>
            </div>
            {hasProfileChanges && (
              <button className="btn btn-primary" style={{ padding: '1rem', fontWeight: 700 }} onClick={handleUpdateProfile}><Check size={20} /> <span>Save Changes</span></button>
            )}
            {(data.user?.pinHash || data.user?.pin) && (
              <button className="btn btn-secondary" style={{ padding: '1rem', color: 'var(--danger)' }} onClick={handleRemovePin}>
                <Trash2 size={18} /> <span>Remove PIN (use without a lock)</span>
              </button>
            )}
          </div>
        </SubviewWrapper>
      );
    }
  } else if (activeView === 'oem') {
    viewContent = (
      <SubviewWrapper title="Background Protection" onBack={() => setActiveView('main')}>
        <div className="flex-col gap-4">
          <div className="card flex-col gap-4">
            <SettingsCardHeader icon={ShieldAlert} title="OEM Background Guide" level="h3" size={20} marginBottom="0.5rem" />
            <p className="text-muted text-sm">
              Some device manufacturers (Xiaomi, OnePlus, Oppo, Vivo, Samsung) apply aggressive battery optimizations that stop background SMS detection.
            </p>
            <p className="text-muted text-sm font-bold">
              To ensure 100% reliable transaction detection, please follow these simple steps:
            </p>

            <div className="flex-col gap-4" style={{ marginTop: '0.5rem' }}>
              <div style={{ padding: '1rem', background: 'var(--bg-color)', border: '1px solid var(--border-color)', borderRadius: '12px' }}>
                <span className="font-bold text-sm block" style={{ color: 'var(--accent)', marginBottom: '0.4rem', textTransform: 'uppercase', letterSpacing: '1px' }}>⚡ All Devices (General)</span>
                <p className="text-xs text-muted" style={{ margin: 0 }}>
                  Go to <strong>Settings &gt; Apps &gt; SpendVault &gt; Battery</strong> &gt; Set to <strong>"Unrestricted"</strong> or "No Restrictions".
                </p>
              </div>

              <div style={{ padding: '1rem', background: 'var(--bg-color)', border: '1px solid var(--border-color)', borderRadius: '12px' }}>
                <span className="font-bold text-sm block" style={{ color: 'var(--accent)', marginBottom: '0.4rem', textTransform: 'uppercase', letterSpacing: '1px' }}>📱 Xiaomi / Redmi / Poco</span>
                <p className="text-xs text-muted" style={{ margin: 0 }}>
                  Enable <strong>Autostart</strong> in App Settings. In Battery Saver, select "No Restrictions". Lock SpendVault in your Recents menu.
                </p>
              </div>

              <div style={{ padding: '1rem', background: 'var(--bg-color)', border: '1px solid var(--border-color)', borderRadius: '12px' }}>
                <span className="font-bold text-sm block" style={{ color: 'var(--accent)', marginBottom: '0.4rem', textTransform: 'uppercase', letterSpacing: '1px' }}>📱 OnePlus / Oppo / Realme</span>
                <p className="text-xs text-muted" style={{ margin: 0 }}>
                  Go to App Info &gt; Battery Usage &gt; Enable <strong>"Allow background activity"</strong> and <strong>"Allow auto-launch"</strong>.
                </p>
              </div>

              <div style={{ padding: '1rem', background: 'var(--bg-color)', border: '1px solid var(--border-color)', borderRadius: '12px' }}>
                <span className="font-bold text-sm block" style={{ color: 'var(--accent)', marginBottom: '0.4rem', textTransform: 'uppercase', letterSpacing: '1px' }}>📱 Vivo / iQOO</span>
                <p className="text-xs text-muted" style={{ margin: 0 }}>
                  Go to Settings &gt; Battery &gt; Background Power Consumption Management &gt; Select SpendVault &gt; Allow <strong>High Background Power Consumption</strong>.
                </p>
              </div>
            </div>
          </div>
        </div>
      </SubviewWrapper>
    );
  } else if (activeView === 'aiFeatures') {
    // The shared Gemini key (BYOK) powers every AI feature. One bar: every Gemini request today, drawn
    // against the safety cap of 50. The cap itself only stops Search-grounded price & logo lookups
    // (see GeminiUsage.ts); the message below says so, and turns red only when that cap is reached.
    const SAFETY_CAP = geminiUsage.searchCap;
    const pct = Math.min(geminiUsage.all / SAFETY_CAP, 1) * 100;
    const atLimit = geminiUsage.search >= SAFETY_CAP;
    const keyDirty = geminiKeyInput.trim() !== '';
    const keyChecking = geminiTestStatus === 'testing';
    const smsFilterOn = !!data.user?.aiSmsFilter;
    viewContent = (
      <SubviewWrapper title="AI Features" onBack={() => setActiveView('main')}>
        <div className="flex-col gap-4">
          <div className="card flex-col gap-3" style={{ padding: '1rem' }}>
            <SettingsCardHeader icon={geminiKeySaved ? Bot : BotOff} title="AI Features (Gemini)" level="h3" size={20} marginBottom="0.5rem" />
            <span className="text-xs text-muted">
              Optional. One Google Gemini key (BYOK) powers all of SpendVault's AI helpers — approximate commodity prices, asset logos, and smarter SMS transaction detection. Get a free key at{' '}
              <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener noreferrer" style={{ color: 'var(--accent)', fontWeight: 600, textDecoration: 'underline' }}>aistudio.google.com</a>. It's stored in the device keystore, never bundled or shared.
            </span>
            <div className="input-group" style={{ marginBottom: 0 }}>
              <label>Gemini API Key {geminiKeySaved && <span style={{ color: 'var(--success)' }}>· saved</span>}</label>
              <input
                type="password"
                className="input-field"
                value={geminiKeyInput}
                onChange={e => { setGeminiKeyInput(e.target.value); setGeminiTestStatus('idle'); }}
                placeholder={geminiKeySaved ? '•••••••• (saved — type to replace)' : 'Paste your Gemini API key'}
                autoComplete="off"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
              />
            </div>
            {geminiTestStatus === 'testing' && <span className="text-xs text-muted">Checking the key…</span>}
            {geminiTestStatus === 'ok' && <span className="text-xs" style={{ color: 'var(--success)' }}>✓ Key works.</span>}
            {geminiTestStatus === 'fail' && <span className="text-xs" style={{ color: 'var(--danger)' }}>✕ {geminiTestError || 'Key test failed. Check the key and your connection.'}</span>}
            {geminiKeySaved && (
              <div className="flex-col gap-2">
                <div className="flex justify-between row-with-action align-center" style={{ fontSize: '0.7rem' }}>
                  <span className="text-mono text-muted" style={{ textTransform: 'uppercase', letterSpacing: '1px' }}>AI requests today</span>
                  <span className="text-mono font-bold" style={{ color: atLimit ? 'var(--danger)' : 'var(--accent)' }}>{geminiUsage.all} / {SAFETY_CAP}</span>
                </div>
                <div style={{ height: '7px', background: 'var(--bg-hover)', borderRadius: '999px', overflow: 'hidden', border: '1px solid var(--border-color)' }}>
                  <div style={{ width: `${pct}%`, height: '100%', background: atLimit ? 'var(--danger)' : 'var(--accent)', borderRadius: '999px', transition: 'width 0.35s ease' }} />
                </div>
                <span className="text-xs text-muted">
                  {atLimit
                    ? `Today's safety limit is reached for price & logo lookups, so prices and logos use saved or manual values until tomorrow. The SMS filter, gift card check and Ask Vault keep working.`
                    : `${SAFETY_CAP} is a safety limit SpendVault sets, not Google's quota. Only automatic price & logo lookups pause at ${SAFETY_CAP} a day; the SMS filter, gift card check and Ask Vault keep working past it.`}
                </span>
              </div>
            )}
            <div className="flex gap-3">
              <button
                className="btn btn-primary"
                style={{ flex: 1, opacity: keyDirty && !keyChecking ? 1 : 0.5, cursor: keyDirty && !keyChecking ? 'pointer' : 'not-allowed' }}
                disabled={!keyDirty || keyChecking}
                onClick={handleSaveGeminiKey}
              >{keyChecking && keyDirty ? 'Checking…' : 'Save Key'}</button>
              {geminiKeySaved && (
                <button
                  className="btn btn-secondary"
                  disabled={geminiTestStatus === 'testing'}
                  onClick={() => { void runGeminiKeyTest(); }}
                >{geminiTestStatus === 'testing' ? 'Testing…' : 'Test'}</button>
              )}
              {geminiKeySaved && <button className="btn btn-secondary" onClick={handleClearGemini}>Remove Key</button>}
            </div>
          </div>

          {/* Ask Vault assistant — opt-in. All platforms. */}
          <div className="card flex-col gap-3" style={{ padding: '1rem' }}>
            <SettingsCardHeader icon={MessageSquare} title="Ask Vault Assistant" level="h3" size={20} marginBottom="0.5rem" />
            <span className="text-xs text-muted">
              An in-app assistant that answers questions about your finances and how SpendVault works. When on, a
              summary of your accounts and transactions (plus the question) is sent to Gemini to answer. Card numbers,
              CVVs, bank account numbers, MPINs and your PIN are never sent. Requires the key above.
            </span>
            <div className="flex justify-between row-with-action align-center">
              <span className="text-sm font-bold">{data.user?.aiAssistant ? 'Enabled' : 'Disabled'}</span>
              <button
                className={`btn ${data.user?.aiAssistant ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => {
                  if (!data.user?.aiAssistant && !geminiKeySaved) {
                    showAlert('Add and save your Gemini key first to enable Ask Vault.', 'AI Features');
                    return;
                  }
                  // Turning Ask Vault off also turns off entry preparation, so turning it back on later
                  // never brings that permission back without the user choosing it again.
                  updateUser({ ...data.user!, aiAssistant: !data.user?.aiAssistant, ...(data.user?.aiAssistant ? { aiAssistantEntries: false } : {}) });
                }}
              >{data.user?.aiAssistant ? 'Turn Off' : 'Turn On'}</button>
            </div>
            {data.user?.aiAssistant && (
              <div className="flex-col gap-2" style={{ borderTop: '1px solid var(--border-color)', paddingTop: '0.75rem' }}>
                <span className="text-sm font-bold">Let Ask Vault prepare entries</span>
                <span className="text-xs text-muted">
                  Ask Vault can prepare expenses, income, transfers, bill payments and Lending &amp; Borrowing
                  entries when you ask it to log something. Each one appears as a card in the chat, and nothing
                  is saved until you tap it: transactions open the usual log form to review and save. It can't
                  edit or delete anything.
                </span>
                <div className="flex justify-between row-with-action align-center">
                  <span className="text-sm font-bold">{data.user?.aiAssistantEntries ? 'Allowed' : 'Not allowed'}</span>
                  <button
                    className={`btn ${data.user?.aiAssistantEntries ? 'btn-primary' : 'btn-secondary'}`}
                    onClick={() => updateUser({ ...data.user!, aiAssistantEntries: !data.user?.aiAssistantEntries })}
                  >{data.user?.aiAssistantEntries ? 'Turn Off' : 'Turn On'}</button>
                </div>
              </div>
            )}
          </div>

          {/* Gift card scan check — opt-in, asked the first time a voucher is scanned with a key saved. */}
          <div className="card flex-col gap-3" style={{ padding: '1rem' }}>
            <SettingsCardHeader icon={Ticket} title="Gift Card Scan Check" level="h3" size={20} marginBottom="0.5rem" />
            <span className="text-xs text-muted">
              When you scan a gift card or e-voucher, the phone reads it first. When on, the photo is then sent to Gemini to
              correct anything the phone misread. The photo includes the card number and PIN. It isn't kept by SpendVault.
              Requires the key above.
            </span>
            <div className="flex justify-between row-with-action align-center">
              <span className="text-sm font-bold">{giftCardCheckOn ? 'Enabled' : 'Disabled'}</span>
              <button
                className={`btn ${giftCardCheckOn ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => {
                  if (!giftCardCheckOn && !geminiKeySaved) {
                    showAlert('Add and save your Gemini key first to enable the gift card scan check.', 'AI Features');
                    return;
                  }
                  setGiftCardGeminiConsent(!giftCardCheckOn);
                  setGiftCardCheckOn(!giftCardCheckOn);
                }}
              >{giftCardCheckOn ? 'Turn Off' : 'Turn On'}</button>
            </div>
          </div>

          {/* AI SMS second filter — opt-in. Android only (SMS access is Android-only). */}
          {Capacitor.getPlatform() === 'android' && (
            <div className="card flex-col gap-3" style={{ padding: '1rem' }}>
              <SettingsCardHeader icon={Sparkles} title="Smarter SMS Filter" level="h3" size={20} marginBottom="0.5rem" />
              <span className="text-xs text-muted">
                When on, bank SMS that pass the on-device keyword detection are sent to Gemini to confirm they're real transactions before logging — dropping EMI offers, promos, and reward-point "credits". The same check also reads the SMS to fill in the vendor, amount and type correctly, and picks which of your accounts it's about: for that, your account names and types are sent with it (never your saved balances, card numbers or account numbers). The SMS goes as the bank wrote it, so the masked card or account digits and any balance it mentions go too. OTPs and personal SMS are excluded on-device and never sent. Requires the key above.
              </span>
              <div className="flex justify-between row-with-action align-center">
                <span className="text-sm font-bold">{smsFilterOn ? 'Enabled' : 'Disabled'}</span>
                <button
                  className={`btn ${smsFilterOn ? 'btn-primary' : 'btn-secondary'}`}
                  onClick={() => {
                    if (!smsFilterOn && !geminiKeySaved) {
                      showAlert('Add and save your Gemini key first to enable the AI SMS filter.', 'AI Features');
                      return;
                    }
                    updateUser({ ...data.user!, aiSmsFilter: !smsFilterOn });
                  }}
                >{smsFilterOn ? 'Turn Off' : 'Turn On'}</button>
              </div>
            </div>
          )}
        </div>
      </SubviewWrapper>
    );
  } else if (activeView === 'commodity') {
    // Vendor (price reference) only — the Gemini key and its daily usage live under AI Features.
    const storedVendor = getCommodityVendor();
    const effectiveInputVendor = geminiVendorInput.trim().toUpperCase() || 'MMTC-PAMP';
    const vendorDirty = geminiKeySaved && effectiveInputVendor !== storedVendor;
    viewContent = (
      <SubviewWrapper title="Commodity Prices" onBack={() => setActiveView('main')}>
        <div className="flex-col gap-4">
          <div className="card flex-col gap-3" style={{ padding: '1rem' }}>
            <SettingsCardHeader icon={Cuboid} title="Commodity Prices (AI)" level="h3" size={20} marginBottom="0.5rem" />
            <span className="text-xs text-muted">
              Auto-fetches an approximate gold/silver ₹/g for your holdings from the vendor below, using your shared Gemini key. Without a key, set a manual ₹/g per commodity account.
            </span>
            {!geminiKeySaved && (
              <span className="text-xs" style={{ color: 'var(--accent)', cursor: 'pointer', fontWeight: 600 }} onClick={() => navigateTo('aiFeatures')}>
                → Add your Gemini key under Settings → AI Features to enable auto-fetch.
              </span>
            )}
            <div className="input-group" style={{ marginBottom: 0, opacity: geminiKeySaved ? 1 : 0.5 }}>
              <label>Vendor (price reference)</label>
              <input
                className="input-field"
                disabled={!geminiKeySaved}
                value={geminiVendorInput}
                onChange={e => setGeminiVendorInput(e.target.value.toUpperCase())}
                placeholder="MMTC-PAMP"
                style={{ textTransform: 'uppercase' }}
                autoCorrect="off"
                spellCheck={false}
              />
              <div className="flex" style={{ marginTop: '0.75rem', gap: '0.85rem', paddingBottom: '0.25rem', alignItems: 'baseline' }}>
                <span className="text-xs text-muted" style={{ fontSize: '0.72rem', fontWeight: 600, flexShrink: 0 }}>Popular:</span>
                <div className="flex align-center flex-wrap" style={{ gap: '0.85rem', minWidth: 0 }}>
                  {POPULAR_COMMODITY_VENDORS.map(v => {
                    const isSelected = effectiveInputVendor === v && geminiVendorInput.trim() !== '';
                    return (
                      <button
                        key={v}
                        type="button"
                        className="btn btn-secondary text-xs"
                        disabled={!geminiKeySaved}
                        style={{
                          padding: '0.35rem 0.75rem',
                          fontSize: '0.72rem',
                          fontWeight: 800,
                          fontFamily: 'var(--font-mono)',
                          borderRadius: '4px',
                          boxShadow: '3px 3px 0 #000',
                          border: isSelected ? '1px solid var(--accent)' : '1px solid var(--border-color)',
                          backgroundColor: isSelected ? 'var(--accent)' : 'var(--bg-hover)',
                          color: isSelected ? '#ffffff' : 'var(--text-primary)',
                          cursor: geminiKeySaved ? 'pointer' : 'not-allowed',
                        }}
                        onClick={() => setGeminiVendorInput(v)}
                      >
                        {v}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
            <span className="text-xs text-muted">
              Prices are approximate AI estimates (may lag the live rate). Set a manual ₹/g on any commodity account for exact valuation.
            </span>
            <div className="flex gap-3">
              <button
                className="btn btn-primary"
                style={{ flex: 1, opacity: vendorDirty ? 1 : 0.5, cursor: vendorDirty ? 'pointer' : 'not-allowed' }}
                disabled={!vendorDirty}
                onClick={handleSaveVendor}
              >Save</button>
            </div>
          </div>
        </div>
      </SubviewWrapper>
    );
  } else if (activeView === 'logos') {
    const logoDirty = logoTokenInput.trim() !== '';
    viewContent = (
      <SubviewWrapper title="Logos" onBack={() => setActiveView('main')}>
        <div className="flex-col gap-4">
          <div className="card flex-col gap-3" style={{ padding: '1rem' }}>
            <SettingsCardHeader icon={ImageIcon} title="Investment Logos" level="h3" size={20} marginBottom="0.5rem" />
            <span className="text-xs text-muted">
              Shows real brand logos for your mutual funds and stocks. Works out of the box using public favicons — no setup needed. For sharper, higher-resolution logos (and better coverage for individual stocks), add a free logo.dev publishable token — get one at{' '}
              <a href="https://www.logo.dev" target="_blank" rel="noopener noreferrer" style={{ color: 'var(--accent)', fontWeight: 600, textDecoration: 'underline' }}>logo.dev</a>. Stocks, and bank or wallet accounts, that the registry doesn't recognise are resolved once via your Gemini key (if set, see Commodity AI): only the holding's or account's name is sent, and the answer is cached. Logos are then fetched from Google's favicon service or logo.dev by the brand's web address. Holdings with no match keep the colored-initials avatar.
            </span>
            <div className="input-group" style={{ marginBottom: 0 }}>
              <label>logo.dev Token {logoTokenSaved && <span style={{ color: 'var(--success)' }}>· saved</span>}</label>
              <input
                type="password"
                className="input-field"
                value={logoTokenInput}
                onChange={e => setLogoTokenInput(e.target.value)}
                placeholder={logoTokenSaved ? '•••••••• (saved — type to replace)' : 'pk_… (optional)'}
                autoComplete="off"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
              />
            </div>
            <div className="flex gap-3">
              <button
                className="btn btn-primary"
                style={{ flex: 1, opacity: logoDirty ? 1 : 0.5, cursor: logoDirty ? 'pointer' : 'not-allowed' }}
                disabled={!logoDirty}
                onClick={handleSaveLogoToken}
              >Save</button>
              {logoTokenSaved && <button className="btn btn-secondary" onClick={handleClearLogoToken}>Remove</button>}
            </div>
          </div>

          {coBrandedCards.length > 0 && (() => {
            const secretDirty = secretInput.trim() !== '';
            const statusLine: { text: string; color: string } | null = wordmarkStatus === 'fetching'
              ? { text: 'Fetching…', color: 'var(--text-secondary)' }
              : wordmarkStatus === 'bad_key' ? { text: 'logo.dev rejected the key — check it is the secret key (sk_…), not the token.', color: 'var(--danger)' }
              : wordmarkStatus === 'no_credits' ? { text: 'Your logo.dev credits have run out for this month.', color: 'var(--danger)' }
              : wordmarkStatus === 'rate_limited' ? { text: 'logo.dev is rate-limiting — try again in a minute.', color: 'var(--danger)' }
              : wordmarkStatus === 'blocked' ? { text: "This browser can't reach logo.dev's Brand API directly. It works in the Android app.", color: 'var(--danger)' }
              : wordmarkStatus === 'error' ? { text: "Couldn't reach logo.dev — check your connection and try again.", color: 'var(--danger)' }
              : secretSaved ? { text: `Logos: ${logosFound} of ${logoWork.length} co-branded card${logoWork.length === 1 ? '' : 's'} · Wordmarks: ${wordmarksFound} of ${wordmarkWork.length}`, color: logosFound + wordmarksFound > 0 ? 'var(--success)' : 'var(--text-secondary)' }
              : null;
            return (
              <div className="card flex-col gap-3" style={{ padding: '1rem' }}>
                <SettingsCardHeader icon={ImageIcon} title="Co-brand Logos" level="h3" size={20} marginBottom="0.5rem" />
                <span className="text-xs text-muted">
                  Takes each co-branded card's round logo, and the brand wordmark printed on the back of the card, from logo.dev's Brand API instead of the logo token above. Which image is the logo and which is the wordmark is logo.dev's choice for each brand. It needs your logo.dev SECRET key (sk_…). Each brand is looked up once, when its card is added or the key is saved (up to 5 credits; the free plan includes $5 a month), and kept on this device. The key stays on this device too, in its secure storage, and is never part of a backup. Until a brand's logo arrives, or if logo.dev has none, the card keeps the logo from the token above; a card with no wordmark keeps the round icon on its back.
                </span>
                <div className="input-group" style={{ marginBottom: 0 }}>
                  <label>logo.dev Secret Key {secretSaved && <span style={{ color: 'var(--success)' }}>· saved</span>}</label>
                  <input
                    type="password"
                    className="input-field"
                    value={secretInput}
                    onChange={e => setSecretInput(e.target.value)}
                    placeholder={secretSaved ? '•••••••• (saved — type to replace)' : 'sk_… (optional)'}
                    autoComplete="off"
                    autoCapitalize="off"
                    autoCorrect="off"
                    spellCheck={false}
                  />
                </div>
                <div className="flex gap-3">
                  <button
                    className="btn btn-primary"
                    style={{ flex: 1, opacity: secretDirty ? 1 : 0.5, cursor: secretDirty ? 'pointer' : 'not-allowed' }}
                    disabled={!secretDirty}
                    onClick={handleSaveSecret}
                  >Save</button>
                  {secretSaved && <button className="btn btn-secondary" onClick={handleClearSecret}>Remove</button>}
                </div>
                {statusLine && <span className="text-xs" style={{ color: statusLine.color }}>{statusLine.text}</span>}
              </div>
            );
          })()}
        </div>
      </SubviewWrapper>
    );
  } else {
    viewContent = (
      <div className="flex-col">
        <div className="flex justify-between align-center" style={{ marginBottom: '1.5rem' }}>
          <h2 className="text-mono" style={{ fontSize: '1.5rem', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '1px' }}>control panel</h2>
        </div>

        <div className="flex justify-between row-with-action align-center" style={{ background: 'var(--bg-card)', padding: '1rem', marginBottom: '2rem', borderRadius: '12px', border: '1px solid var(--border-color)' }}>
          <div className="flex align-center gap-3">
            <ProfileAvatar size={44} onClick={() => navigateTo('profile')} />
            <div className="flex-col gap-0" onClick={() => navigateTo('profile')} style={{ cursor: 'pointer' }}>
              <span style={{ fontWeight: 600 }}>{data.user?.name}</span>
            </div>
          </div>
          <button className="btn btn-secondary text-xs" style={{ borderRadius: '20px' }} onClick={() => navigateTo('profile')}>details</button>
        </div>

        <div className="tour-profile-features">
          <SectionHeader title="preferences" first={true} />
          <div className="grid" style={{ gridTemplateColumns: 'repeat(2, 1fr)', gap: '1rem' }}>
            <GridButton icon={Tags} label="Categories" onClick={() => navigateTo('categories')} />
            <GridButton icon={Briefcase} label="Account Types" onClick={() => navigateTo('accountTypes')} />
            <GridButton icon={Hash} label="Tags" onClick={() => navigateTo('tags')} />
            <GridButton icon={Moon} label="App Theme" onClick={() => navigateTo('theme')} />
          </div>

          {/* Smart Features — passive logging + automation + AI helpers. Always shown so every
              feature is discoverable; platform-specific items gate themselves. Whole grid is the
              tour spotlight target (tour-smart-features). */}
          {(
            <>
              <SectionHeader title="Smart Features" />
              <div className="grid tour-smart-features" style={{ gridTemplateColumns: 'repeat(2, 1fr)', gap: '1rem' }}>
                <GridToggleButton
                  icon={RotateCcw}
                  label="Passive Logs"
                  active={!!data.user?.enablePassiveTransactions}
                  onClick={() => {
                    if (!data.user?.enablePassiveTransactions) {
                      setConfirmConfig({
                        title: "Enable Passive Logs?",
                        message: "Passive Logs allow you to flag specific transactions to be excluded from your main Spends and Income analytics. This is perfect for pass-through expenses — a bill you paid for friends, a purchase made on someone else's behalf — without distorting your actual budget statistics. Transfers, CC payments, refunds, investments and lending & borrowing are already left out automatically, so the option doesn't appear for them. It also lets a transaction you link to a group split or a lending entry leave your friend's part out on its own.",
                        confirmLabel: "Enable",
                        onConfirm: () => {
                          updateUser({ ...data.user!, enablePassiveTransactions: true });
                          setConfirmConfig(null);
                        }
                      });
                    } else {
                      updateUser({ ...data.user!, enablePassiveTransactions: false });
                    }
                  }}
                />
                {Capacitor.getPlatform() === 'android' && (
                  <GridToggleButton
                    icon={Sparkles}
                    label="Auto-Log SMS"
                    active={!!data.user?.autoLogSms}
                    onClick={async () => {
                      // Turning OFF — just disable, no prompts.
                      if (data.user?.autoLogSms) {
                        updateUser({ ...data.user!, autoLogSms: false });
                        return;
                      }

                      // Local "background alerts" rationale dialog → requests the notification permission.
                      // Shared by the first-run grant flow and the re-enable path below.
                      const offerNotificationAlerts = () => {
                        setConfirmConfig({
                          title: "Notification Alerts",
                          message: "Would you also like to receive push-style local alerts when new transactions are auto-detected in the background?",
                          confirmLabel: "Enable Alerts",
                          cancelLabel: "Skip",
                          isDanger: false,
                          onConfirm: async () => {
                            try {
                              if (Capacitor.isNativePlatform()) {
                                await SmsReader.requestPermissions({ permissions: ['notifications'] });
                              }
                            } catch (e) {
                              console.error("Notification permission skipped/failed:", e);
                            }
                            setConfirmConfig(null);
                          }
                        });
                      };

                      // Turning ON. If SMS permission was already granted in a prior session (e.g. the
                      // user toggled this off and is now re-enabling), the OS won't re-prompt — so skip
                      // the SMS rationale dialog and just re-enable silently. Still re-offer notification
                      // alerts when that permission isn't granted yet, so a first-run "Skip" isn't permanent.
                      try {
                        if (Capacitor.isNativePlatform()) {
                          const status = await SmsReader.checkPermissions();
                          if (status.sms === 'granted') {
                            updateUser({ ...data.user!, autoLogSms: true });
                            if (status.notifications !== 'granted') offerNotificationAlerts();
                            return;
                          }
                        }
                      } catch (e) {
                        console.error("SMS permission check failed:", e);
                      }

                      // Google Play's prominent disclosure for RECEIVE_SMS: shown in the app, before the
                      // system prompt, saying what is read, what is kept, and what (if anything) leaves
                      // the phone — and the user must actively agree. Keep it in step with the privacy
                      // policy (docs/privacy-policy.html) and docs/PLAY_STORE.md.
                      setConfirmConfig({
                        title: "Auto-Log SMS",
                        message: [
                          "SpendVault receives your incoming SMS — including while the app is closed — to spot bank, card and UPI transaction alerts and turn them into entries for you to review.",
                          "• Each new SMS is checked on this phone. Messages that aren't transaction alerts are dropped straight away and never saved.",
                          "• A detected alert waits on this phone until you add or dismiss it. The entry you add keeps only the amount, merchant, account and date — never the message itself.",
                          "• SMS are never uploaded to SpendVault or shared — except that if you turn on the AI SMS filter, a detected alert's text is sent to Google Gemini with your own API key to double-check it.",
                          "• Messages already in your inbox are never read.",
                          "Turn this off here any time.",
                        ].join("\n\n"),
                        confirmLabel: "Agree & Continue",
                        cancelLabel: "No Thanks",
                        isDanger: false,
                        onConfirm: async () => {
                          try {
                            const status = await SmsReader.checkPermissions();
                            if (status.sms === 'denied') {
                              showAlert("SMS permission is permanently denied. Please enable it in your phone's App Settings to use this feature.", "Permission Required");
                              setConfirmConfig(null);
                              return;
                            }

                            // 1. Request SMS permission first — SMS alone. With no argument the plugin asks for
                            // every alias it declares, so Android put its notification prompt up before the
                            // "Notification Alerts" explanation below ever had a chance to say what it's for.
                            const result = await SmsReader.requestPermissions({ permissions: ['sms'] });
                            if (result.sms === 'granted') {
                              // SMS granted! Immediately enable SMS auto-logging
                              updateUser({ ...data.user!, autoLogSms: true });

                              // 2. Show background notification rationale
                              offerNotificationAlerts();
                            } else {
                              showAlert("Permission denied. Auto-logging cannot be enabled.", "Permission Denied");
                              setConfirmConfig(null);
                            }
                          } catch (e) {
                            console.error("SMS permission flow failed:", e);
                            updateUser({ ...data.user!, autoLogSms: true });
                            setConfirmConfig(null);
                          }
                        }
                      });
                    }}
                  />
                )}
                <GridToggleButton
                  icon={geminiKeySaved ? Bot : BotOff}
                  label="AI Features"
                  active={geminiKeySaved}
                  onClick={() => navigateTo('aiFeatures')}
                />
                {hasCommodity && (
                  <GridToggleButton
                    icon={Cuboid}
                    label="Commodity AI"
                    active={geminiKeySaved}
                    onClick={() => navigateTo('commodity')}
                  />
                )}
                {(hasInvestments || coBrandedCards.length > 0) && (
                  <GridToggleButton
                    icon={ImageIcon}
                    label="Logos"
                    active={logoTokenSaved || secretSaved}
                    onClick={() => navigateTo('logos')}
                  />
                )}
              </div>
            </>
          )}

          <SectionHeader title="data management" />
          <div className="grid" style={{ gridTemplateColumns: 'repeat(2, 1fr)', gap: '1rem' }}>
            <GridButton icon={Download} label="Export Data" onClick={() => navigateTo('export')} />
            <GridButton icon={Upload} label="Import Data" onClick={() => navigateTo('import')} />
            <GridButton icon={Database} label="Wipe Data" onClick={() => navigateTo('clear')} />
          </div>
          <SectionHeader title="support & info" />
          <div className="grid" style={{ gridTemplateColumns: 'repeat(2, 1fr)', gap: '1rem' }}>
            {Capacitor.isNativePlatform() && (
              <GridButton icon={ShieldAlert} label="Background Guide" onClick={() => navigateTo('oem')} />
            )}
            <GridButton icon={HelpCircle} label="Help Center" onClick={() => navigateTo('help')} />
            <GridButton icon={Info} label="App About" onClick={() => navigateTo('about')} />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-col">
      {viewContent}

      {isActionSheetOpen && (
        <div className="modal-overlay action-sheet-modal" onClick={() => setIsActionSheetOpen(false)}>
          <div className="modal-content action-sheet-modal" onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <h3>Profile Photo</h3>
              <button onClick={() => setIsActionSheetOpen(false)}>
                <CloseIcon />
              </button>
            </div>
            <div className="modal-body flex-col gap-3">
              {data.user?.profileImage && (
                <button
                  className="btn btn-secondary w-100 flex-row align-center gap-3"
                  style={{ justifyContent: 'flex-start', padding: '1rem' }}
                  onClick={() => { setIsViewModeOpen(true); setIsActionSheetOpen(false); }}
                >
                  <Eye size={20} /> <span>View Photo</span>
                </button>
              )}
              <button
                className="btn btn-secondary w-100 flex-row align-center gap-3"
                style={{ justifyContent: 'flex-start', padding: '1rem' }}
                onClick={() => { fileInputRef.current?.click(); setIsActionSheetOpen(false); }}
              >
                <Camera size={20} /> <span>{data.user?.profileImage ? 'Change Photo' : 'Upload Photo'}</span>
              </button>
              {data.user?.profileImage && (
                <button
                  className="btn btn-secondary w-100 flex-row align-center gap-3 text-danger"
                  style={{ justifyContent: 'flex-start', padding: '1rem' }}
                  onClick={() => { removeProfileImage(); setIsActionSheetOpen(false); }}
                >
                  <Trash2 size={20} /> <span>Remove Photo</span>
                </button>
              )}
            </div>
            <div className="modal-footer">
              <button className="btn btn-secondary w-100" style={{ padding: '1rem' }} onClick={() => setIsActionSheetOpen(false)}>
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {isViewModeOpen && data.user?.profileImage && (
        <div className="modal-overlay" style={{ background: '#000' }} onClick={() => setIsViewModeOpen(false)}>
          <button
            style={{ position: 'absolute', top: 'calc(var(--safe-area-inset-top) + 1rem)', right: '1rem', background: 'rgba(255,255,255,0.1)', border: 'none', borderRadius: '50%', width: '40px', height: '40px', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff', zIndex: 100 }}
            onClick={() => setIsViewModeOpen(false)}
          >
            <CloseIcon size={24} />
          </button>
          <img
            src={data.user?.profileImage}
            style={{ width: '100%', height: '100%', objectFit: 'contain' }}
            alt="Profile Full"
          />
        </div>
      )}

      {isCropperOpen && tempImage && (
        <div className="modal-overlay">
          <div className="modal-content">
            <div className="modal-header">
              <h3>Crop Profile Picture</h3>
              <button onClick={() => setIsCropperOpen(false)}><CloseIcon /></button>
            </div>
            <div className="modal-body flex-col align-center gap-6">
              <div
                className="crop-viewport"
                onMouseDown={() => setIsDragging(true)}
                onMouseMove={(e) => { if (isDragging) setPosition(prev => ({ x: prev.x + e.movementX, y: prev.y + e.movementY })); }}
                onMouseUp={() => setIsDragging(false)}
                onMouseLeave={() => setIsDragging(false)}
                onTouchStart={(e) => { touchStart.current = { x: e.touches[0].clientX, y: e.touches[0].clientY }; setIsDragging(true); }}
                onTouchMove={(e) => {
                  if (isDragging) {
                    const dx = e.touches[0].clientX - touchStart.current.x;
                    const dy = e.touches[0].clientY - touchStart.current.y;
                    setPosition(prev => ({ x: prev.x + dx, y: prev.y + dy }));
                    touchStart.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
                  }
                }}
                onTouchEnd={() => setIsDragging(false)}
              >
                <img
                  src={tempImage || undefined}
                  style={{
                    transform: `translate(${position.x}px, ${position.y}px) scale(${scale})`,
                    cursor: isDragging ? 'grabbing' : 'grab',
                    width: imgIsLandscape ? 'auto' : '100%',
                    height: imgIsLandscape ? '100%' : 'auto'
                  }}
                  onDragStart={e => e.preventDefault()}
                  alt="Temp"
                />
              </div>
              <div className="w-100 flex-col gap-2">
                <div className="flex justify-between text-xs text-muted"><ZoomIn size={14} /><span>ZOOM LEVEL</span></div>
                <input type="range" min="1" max="4" step="0.01" value={scale} onChange={e => setScale(parseFloat(e.target.value))} className="w-100" style={{ accentColor: 'var(--accent)' }} />
              </div>

              <p className="text-xs text-muted text-center"><Move size={12} /> Drag photo to reposition</p>
            </div>
            <div className="modal-footer">
              <button className="btn btn-secondary" onClick={() => setIsCropperOpen(false)}>Cancel</button>
              <button className="btn btn-primary" onClick={saveCroppedImage}>Set Photo</button>
            </div>
          </div>
        </div>
      )}

      <style>{`
        .crop-viewport { width: 300px; height: 300px; border-radius: 50%; overflow: hidden; background: #000; border: 4px solid var(--border-color); position: relative; display: flex; align-items: center; justify-content: center; touch-action: none; }
        .crop-viewport img { max-width: none; flex-shrink: 0; }
      `}</style>
      {passphraseDialog}
      {/* Custom Confirmation Dialog */}
      <ConfirmDialog
        isOpen={!!confirmConfig}
        title={confirmConfig?.title}
        message={confirmConfig?.message || ''}
        confirmLabel={confirmConfig?.confirmLabel}
        /* Forwarded, finally. The state below has always declared cancelLabel and the notification
           dialog has always set it to "Skip", but this line was missing, so it fell back to the
           default "Cancel" — mid-flow, one dialog after granting SMS permission, where "Cancel"
           reads as "abandon this" rather than "keep SMS logging, just no alerts". */
        cancelLabel={confirmConfig?.cancelLabel}
        isDanger={confirmConfig?.isDanger}
        isAlert={confirmConfig?.isAlert}
        onConfirm={() => confirmConfig?.onConfirm()}
        onCancel={() => setConfirmConfig(null)}
      />
    </div>
  );
}
