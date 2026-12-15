import { signUpAction } from '@/lib/actions/auth';
import { SignupForm } from './form';

export default function SignupPage() {
  return <SignupForm signUpAction={signUpAction} />;
}
