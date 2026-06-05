/**
 * Login Screen - Email entry for OTP authentication
 * Updated: Request SIM permissions upfront to fix release build SIM detection
 */

import React, { useState, useEffect } from 'react';
import {
  View,
  Image,
  Text,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  Linking,
  ActivityIndicator,
  PermissionsAndroid,
  Alert,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useAuth } from '../../context/AuthContext';
import { RootStackParamList } from '../../App';
import { StorageService } from '../../services/StorageService';
import COLORS from '../../constants/colors';
import { SPACING, FONT_SIZE } from '../../constants/spacing';

type Props = NativeStackScreenProps<RootStackParamList, 'Login'>;

// All permissions needed for the app
const ALL_PERMISSIONS = [
  'android.permission.READ_PHONE_STATE',
  'android.permission.READ_PHONE_NUMBERS',
  'android.permission.READ_CALL_LOG',
  'android.permission.READ_SMS',
];

const LoginScreen: React.FC<Props> = ({ navigation }) => {
  const { login } = useAuth();
  const [email, setEmail] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');
  const [isRequestingPermissions, setIsRequestingPermissions] = useState(true);
  const [permissionsGranted, setPermissionsGranted] = useState(false);
  const [permissionStatus, setPermissionStatus] = useState<{
    phoneState: boolean;
    callLog: boolean;
    sms: boolean;
  }>({
    phoneState: false,
    callLog: false,
    sms: false,
  });

  // Request permissions on mount
  useEffect(() => {
    requestPermissionsOnLoad();
  }, []);

  const requestPermissionsOnLoad = async () => {
    if (Platform.OS !== 'android') {
      setPermissionsGranted(true);
      setIsRequestingPermissions(false);
      return;
    }

    try {
      console.log('[LoginScreen] Checking/requesting permissions...');

      // First check if permissions are already granted
      const hasPhoneState = await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.READ_PHONE_STATE);
      const hasCallLog = await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.READ_CALL_LOG);
      const hasSms = await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.READ_SMS);

      setPermissionStatus({
        phoneState: hasPhoneState,
        callLog: hasCallLog,
        sms: hasSms,
      });

      // If essential permission (Phone State) is granted, we're good for SIM detection
      if (hasPhoneState) {
        console.log('[LoginScreen] Essential permission already granted');
        setPermissionsGranted(true);
        await StorageService.setPermissionsGranted(true);
        setIsRequestingPermissions(false);
        return;
      }

      // Request all permissions together
      console.log('[LoginScreen] Requesting permissions...');

      const permissionsToRequest = Platform.Version >= 29
        ? ALL_PERMISSIONS
        : ALL_PERMISSIONS.filter(p => p !== 'android.permission.READ_PHONE_NUMBERS');

      const results = await PermissionsAndroid.requestMultiple(permissionsToRequest as any);

      console.log('[LoginScreen] Permission results:', JSON.stringify(results));

      const phoneStateGranted = results['android.permission.READ_PHONE_STATE'] === PermissionsAndroid.RESULTS.GRANTED;
      const callLogGranted = results['android.permission.READ_CALL_LOG'] === PermissionsAndroid.RESULTS.GRANTED;
      const smsGranted = results['android.permission.READ_SMS'] === PermissionsAndroid.RESULTS.GRANTED;

      setPermissionStatus({
        phoneState: phoneStateGranted,
        callLog: callLogGranted,
        sms: smsGranted,
      });

      if (phoneStateGranted) {
        setPermissionsGranted(true);
        await StorageService.setPermissionsGranted(true);
      } else {
        console.warn('[LoginScreen] READ_PHONE_STATE permission not granted - SIM detection may fail');
      }

    } catch (error) {
      console.error('[LoginScreen] Error requesting permissions:', error);
    } finally {
      setIsRequestingPermissions(false);
    }
  };

  const requestMissingPermissions = async () => {
    if (Platform.OS !== 'android') {
      return;
    }

    try {
      setIsRequestingPermissions(true);

      const permissionsToRequest = Platform.Version >= 29
        ? ALL_PERMISSIONS
        : ALL_PERMISSIONS.filter(p => p !== 'android.permission.READ_PHONE_NUMBERS');

      const results = await PermissionsAndroid.requestMultiple(permissionsToRequest as any);

      const phoneStateGranted = results['android.permission.READ_PHONE_STATE'] === PermissionsAndroid.RESULTS.GRANTED;
      const callLogGranted = results['android.permission.READ_CALL_LOG'] === PermissionsAndroid.RESULTS.GRANTED;
      const smsGranted = results['android.permission.READ_SMS'] === PermissionsAndroid.RESULTS.GRANTED;

      setPermissionStatus({
        phoneState: phoneStateGranted,
        callLog: callLogGranted,
        sms: smsGranted,
      });

      if (phoneStateGranted) {
        setPermissionsGranted(true);
        await StorageService.setPermissionsGranted(true);
      }

    } catch (error) {
      console.error('[LoginScreen] Error requesting missing permissions:', error);
    } finally {
      setIsRequestingPermissions(false);
    }
  };

  // Validate email format
  const validateEmail = (email: string): { isValid: boolean; message: string } => {
    if (!email || email.trim() === '') {
      return { isValid: false, message: 'Email ID is required' };
    }

    const trimmedEmail = email.trim().toLowerCase();

    if (trimmedEmail.includes(' ')) {
      return { isValid: false, message: 'Email ID cannot contain spaces' };
    }

    const atCount = (trimmedEmail.match(/@/g) || []).length;
    if (atCount === 0) {
      return { isValid: false, message: 'Email ID must contain @ symbol' };
    }
    if (atCount > 1) {
      return { isValid: false, message: 'Email ID cannot contain multiple @ symbols' };
    }

    const [localPart, domain] = trimmedEmail.split('@');

    if (!localPart || localPart.length === 0) {
      return { isValid: false, message: 'Please enter the part before @ in your email ID' };
    }

    if (localPart.includes('..') || (domain && domain.includes('..'))) {
      return { isValid: false, message: 'Email ID cannot contain consecutive dots (..)' };
    }

    if (!domain || domain.length === 0) {
      return { isValid: false, message: 'Please enter a domain after @ (e.g., gmail.com)' };
    }

    if (!domain.includes('.')) {
      return { isValid: false, message: 'Domain must contain a dot (e.g., gmail.com)' };
    }

    const domainParts = domain.split('.');
    const tld = domainParts[domainParts.length - 1];
    if (!tld || tld.length < 2) {
      return { isValid: false, message: 'Please enter a valid domain extension (e.g., .com, .in)' };
    }

    const emailRegex = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/;

    if (!emailRegex.test(trimmedEmail)) {
      return { isValid: false, message: 'Please enter a valid email ID (e.g., user@example.com)' };
    }

    if (localPart.startsWith('.') || localPart.startsWith('-')) {
      return { isValid: false, message: 'Email ID cannot start with . or -' };
    }

    if (localPart.endsWith('.')) {
      return { isValid: false, message: 'Email ID cannot end with a dot before @' };
    }

    return { isValid: true, message: '' };
  };

  const handleSendOTP = async () => {
    setError('');

    const validation = validateEmail(email);
    if (!validation.isValid) {
      setError(validation.message);
      return;
    }

    // Warn if essential permissions not granted
    if (!permissionsGranted && !permissionStatus.phoneState) {
      Alert.alert(
        'Permission Required',
        'Phone permission is required for SIM verification. Please grant the permission to continue.\n\nWould you like to grant it now?',
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Grant Permission',
            onPress: async () => {
              await requestMissingPermissions();
            }
          },
        ]
      );
      return;
    }

    setIsLoading(true);
    try {
      const result = await login(email.trim().toLowerCase());
      if (result.success) {
        navigation.navigate('OTP', { email: email.trim().toLowerCase() });
      } else {
        const errorMessage = result.message || 'Failed to send OTP';
        if (errorMessage.toLowerCase().includes('not found') ||
            errorMessage.toLowerCase().includes('not registered') ||
            errorMessage.toLowerCase().includes('user not found')) {
          setError('This email is not registered. Please check your email or contact your administrator.');
        } else if (errorMessage.toLowerCase().includes('invalid') ||
                   errorMessage.toLowerCase().includes('invalid email')) {
          setError('Please enter a valid email ID.');
        } else if (errorMessage.toLowerCase().includes('inactive') ||
                   errorMessage.toLowerCase().includes('disabled') ||
                   errorMessage.toLowerCase().includes('deactivated')) {
          setError('Your account has been deactivated. Please contact your administrator.');
        } else {
          setError(errorMessage);
        }
      }
    } catch (err: any) {
      console.error('Login error:', err);
      setError('Unable to connect to server. Please check your internet connection and try again.');
    } finally {
      setIsLoading(false);
    }
  };

  // Show loading while checking permissions
  if (isRequestingPermissions) {
    return (
      <SafeAreaView style={styles.container}>
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color={COLORS.primary} />
          <Text style={styles.loadingText}>Setting up app permissions...</Text>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={styles.keyboardView}
      >
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
        >
          {/* Header */}
          <View style={styles.header}>
            <View style={styles.logoCircle}>
              <Image
                source={require('../../../assets/SimLogo.png')}
                style={styles.logo}
                resizeMode="contain"
              />
            </View>
            <Text style={styles.title}>Welcome to SIM Manager</Text>
            <Text style={styles.subtitle}>
              Enter your email id to receive an OTP
            </Text>
          </View>

          {/* Permission Status Banner */}
          {!permissionStatus.phoneState && (
            <View style={styles.permissionBanner}>
              <Text style={styles.permissionBannerIcon}>⚠️</Text>
              <View style={styles.permissionBannerContent}>
                <Text style={styles.permissionBannerTitle}>Permission Required</Text>
                <Text style={styles.permissionBannerText}>
                  Phone permission is needed for SIM verification. Tap to grant permission.
                </Text>
              </View>
              <TouchableOpacity
                style={styles.permissionBannerButton}
                onPress={requestMissingPermissions}
              >
                <Text style={styles.permissionBannerButtonText}>Grant</Text>
              </TouchableOpacity>
            </View>
          )}

          {/* Form */}
          <View style={styles.form}>
            <Text style={styles.label}>
              Email ID<Text style={{ color: 'red' }}>*</Text>
            </Text>
            <TextInput
              style={[styles.input, error ? styles.inputError : null]}
              value={email}
              onChangeText={(text) => {
                setEmail(text);
                if (error) setError('');
              }}
              placeholder="user@gmail.com"
              placeholderTextColor="#94A3B8"
              keyboardType="email-address"
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="email"
            />

            {error ? (
              <View style={styles.errorContainer}>
                <Text style={styles.errorIcon}>⚠️</Text>
                <Text style={styles.errorText}>{error}</Text>
              </View>
            ) : null}

            <TouchableOpacity
              style={[
                styles.button,
                (isLoading || !email) && styles.buttonDisabled,
              ]}
              onPress={handleSendOTP}
              disabled={isLoading || !email}
            >
              {isLoading ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <Text style={styles.buttonText}>Send OTP</Text>
              )}
            </TouchableOpacity>
          </View>

          {/* Footer */}
          <View style={styles.footer}>
            <Text style={styles.footerText}>
              By continuing, you agree to our{'\n'}
              <Text
                style={styles.link}
                onPress={() => Linking.openURL('https://simtrackr.b100x.in/terms-of-service')}
              >
                Terms of Service
              </Text>
              {' '}and{' '}
              <Text
                style={styles.link}
                onPress={() => Linking.openURL('https://simtrackr.b100x.in/privacy-policy')}
              >
                Privacy Policy
              </Text>
            </Text>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F8FAFC',
  },
  logo: {
    width: 70,
    height: 70,
  },
  keyboardView: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
    paddingHorizontal: 24,
    paddingTop: 40,
  },
  header: {
    alignItems: 'center',
    marginBottom: 40,
  },
  logoCircle: {
    width: 80,
    height: 80,
    borderRadius: 40,
    backgroundColor: '#3B82F6',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 16,
  },
  title: {
    fontSize: 24,
    fontWeight: '700',
    color: '#1E293B',
    marginBottom: 8,
    textAlign: 'center',
  },
  subtitle: {
    fontSize: 14,
    color: '#64748B',
    textAlign: 'center',
    lineHeight: 22,
  },
  permissionBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FEF3C7',
    borderRadius: 12,
    padding: 12,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: '#F59E0B',
  },
  permissionBannerIcon: {
    fontSize: 20,
    marginRight: 10,
  },
  permissionBannerContent: {
    flex: 1,
  },
  permissionBannerTitle: {
    fontSize: 14,
    fontWeight: '600',
    color: '#92400E',
    marginBottom: 2,
  },
  permissionBannerText: {
    fontSize: 12,
    color: '#92400E',
    lineHeight: 16,
  },
  permissionBannerButton: {
    backgroundColor: '#F59E0B',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 6,
    marginLeft: 8,
  },
  permissionBannerButtonText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '600',
  },
  form: {
    marginBottom: 32,
  },
  label: {
    fontSize: 14,
    fontWeight: '500',
    color: '#1E293B',
    marginBottom: 8,
  },
  input: {
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 12,
    marginBottom: 8,
    paddingHorizontal: 16,
    paddingVertical: 14,
    fontSize: 16,
    fontWeight: '500',
    color: '#1E293B',
  },
  inputError: {
    borderColor: '#EF4444',
    backgroundColor: '#FEF2F2',
  },
  errorContainer: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    backgroundColor: '#FEF2F2',
    borderRadius: 8,
    padding: 12,
    marginBottom: 12,
    borderLeftWidth: 3,
    borderLeftColor: '#EF4444',
  },
  errorIcon: {
    fontSize: 14,
    marginRight: 8,
  },
  errorText: {
    flex: 1,
    fontSize: 13,
    color: '#DC2626',
    lineHeight: 18,
  },
  button: {
    backgroundColor: '#3B82F6',
    borderRadius: 12,
    paddingVertical: 16,
    alignItems: 'center',
    marginTop: 8,
  },
  buttonDisabled: {
    opacity: 0.5,
  },
  buttonText: {
    fontSize: 16,
    fontWeight: '600',
    color: '#FFFFFF',
  },
  footer: {
    marginTop: 'auto',
    paddingBottom: 24,
    alignItems: 'center',
  },
  footerText: {
    fontSize: 12,
    color: '#64748B',
    textAlign: 'center',
    lineHeight: 20,
  },
  link: {
    color: '#3B82F6',
    fontWeight: '500',
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  loadingText: {
    marginTop: 16,
    fontSize: 16,
    color: '#64748B',
  },
});

export default LoginScreen;