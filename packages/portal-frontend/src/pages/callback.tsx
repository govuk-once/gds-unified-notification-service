import { Island } from '../components/Island';
import CallbackHandler from '../islands/CallbackHandler';
import { Template } from '../layout/Template';

export default function CallbackPage() {
  return (
    <Template pageTitle="Signing in" navigation={[]}>
      <Island name="callback-handler" props={{}}>
        <CallbackHandler />
      </Island>
    </Template>
  );
}
