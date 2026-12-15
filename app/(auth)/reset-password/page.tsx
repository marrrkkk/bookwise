import { resetPasswordAction } from '@/lib/actions/auth';
import { ResetPasswordForm } from './form';

export default function ResetPasswordPage() {
  return <ResetPasswordForm resetPasswordAction={resetPasswordAction} />;
}
