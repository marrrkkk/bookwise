import { requestPasswordResetAction } from '@/lib/actions/auth';
import { ForgotPasswordForm } from './form';

export default function ForgotPasswordPage() {
  return (
    <ForgotPasswordForm
      requestPasswordResetAction={requestPasswordResetAction}
    />
  );
}
