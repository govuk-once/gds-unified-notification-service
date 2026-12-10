import { Island } from '../components/Island';
import SignOutHandler from '../islands/SignOutHandler';
import { Template } from '../layout/Template';

export default function SignOutPage() {
  return (
    <Template pageTitle="Signing out" navigation={[]}>
      <Island name="sign-out-handler" props={{}}>
        <SignOutHandler />
      </Island>
    </Template>
  );
}
