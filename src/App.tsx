import { BankingVaultApp } from '@/src/app/BankingVaultApp';
import { VaultErrorBoundary } from '@/src/components/VaultErrorBoundary';

export default function App() {
  return (
    <VaultErrorBoundary>
      <BankingVaultApp />
    </VaultErrorBoundary>
  );
}
