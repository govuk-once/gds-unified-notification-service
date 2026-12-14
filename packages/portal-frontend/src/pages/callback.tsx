import { Island } from '../components/Island';
import SignInCallbackHandler from '../islands/SignInCallbackHandler';
import { Template } from '../layout/Template';

export default function SignInCallbackPage() {
  return (
    <Template pageTitle="Signing in" navigation={[]}>
      <Island name="sign-in-callback-handler" props={{}}>
        <SignInCallbackHandler />
      </Island>
    </Template>
  );
}
