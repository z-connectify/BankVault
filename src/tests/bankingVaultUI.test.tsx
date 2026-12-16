import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { BankingVaultApp } from '@/src/app/BankingVaultApp';
import { MemoryVaultStore } from '@/src/db/indexedDb';

describe('BankingVaultApp UI Integration', () => {
  it('supports vault initialization, adding multiple accounts with leading zeros, searching, masking, individual pencil editing, edit cancellation, and locking', async () => {
    const store = new MemoryVaultStore();
    render(<BankingVaultApp store={store} />);

    // Initial landing hero displays 0 saved accounts and Setup Required
    expect(screen.getByTestId('total-account-count')).toHaveTextContent('0');
    expect(screen.getByTestId('vault-lock-state')).toHaveTextContent('Setup Required');

    // Click Set Master Password
    fireEvent.click(screen.getAllByRole('button', { name: /Set Master Password/i })[0]);
    const lockDialog = screen.getByRole('dialog');
    fireEvent.change(within(lockDialog).getByLabelText(/^Master Password$/i), {
      target: { value: 'VaultMasterPass#2026' },
    });
    fireEvent.change(within(lockDialog).getByLabelText(/Confirm Master Password/i), {
      target: { value: 'VaultMasterPass#2026' },
    });
    fireEvent.click(within(lockDialog).getByRole('button', { name: /Initialize & Unlock/i }));

    await waitFor(() => {
      expect(screen.getByTestId('vault-lock-state')).toHaveTextContent('Unlocked');
    });

    // Add first account (with leading zeros)
    fireEvent.click(screen.getAllByRole('button', { name: /Add Bank Details/i })[0]);
    const dialog1 = screen.getByRole('dialog');
    fireEvent.change(within(dialog1).getByLabelText(/Bank Name/i), {
      target: { value: 'State Bank of India' },
    });
    fireEvent.change(within(dialog1).getByLabelText(/Bank URL/i), {
      target: { value: 'https://retail.onlinesbi.sbi' },
    });
    fireEvent.change(within(dialog1).getByLabelText(/Account Number/i), {
      target: { value: '000123456789' },
    });
    fireEvent.change(within(dialog1).getByLabelText(/Account Type/i), {
      target: { value: 'Savings' },
    });
    fireEvent.change(within(dialog1).getByLabelText(/Customer ID/i), {
      target: { value: '00987654' },
    });
    fireEvent.change(within(dialog1).getByLabelText(/IFSC Code/i), {
      target: { value: 'sbin0001234' },
    });
    fireEvent.change(within(dialog1).getByLabelText(/User ID/i), {
      target: { value: 'sbi_user_alpha' },
    });
    fireEvent.change(within(dialog1).getByLabelText(/^Login Password/i), {
      target: { value: 'SbiLogin#123' },
    });
    fireEvent.change(within(dialog1).getByLabelText(/^Transaction Password/i), {
      target: { value: 'SbiTxn#456' },
    });
    fireEvent.change(within(dialog1).getByLabelText(/^Card Number/i), {
      target: { value: '4532012345678901' },
    });
    fireEvent.change(within(dialog1).getByLabelText(/^Card CVV/i), {
      target: { value: '742' },
    });
    fireEvent.change(within(dialog1).getByLabelText(/^Card PIN/i), {
      target: { value: '9510' },
    });
    fireEvent.click(within(dialog1).getByRole('button', { name: /Save Bank Details/i }));

    await waitFor(() => {
      expect(screen.getByTestId('total-account-count')).toHaveTextContent('1');
    });

    // Verify masked by default and eye reveal preserves leading zeros & debit card details
    const detailsView = screen.getByTestId('bank-details-view');
    expect(within(detailsView).getByText('SBIN0001234')).toBeInTheDocument();
    expect(within(detailsView).queryByText('000123456789')).not.toBeInTheDocument();
    expect(within(detailsView).queryByText('SbiLogin#123')).not.toBeInTheDocument();
    expect(within(detailsView).queryByText('4532012345678901')).not.toBeInTheDocument();
    expect(within(detailsView).queryByText('742')).not.toBeInTheDocument();
    expect(within(detailsView).queryByText('9510')).not.toBeInTheDocument();

    fireEvent.click(within(detailsView).getByRole('button', { name: 'Show Account Number' }));
    expect(within(detailsView).getByText('000123456789')).toBeInTheDocument();

    fireEvent.click(within(detailsView).getByRole('button', { name: 'Show Card Number' }));
    expect(within(detailsView).getByText('4532012345678901')).toBeInTheDocument();

    // Test editing Card PIN individually
    fireEvent.click(within(detailsView).getByRole('button', { name: 'Edit Card PIN' }));
    const pinRow = within(detailsView).getByTestId('editable-field-cardPin');
    fireEvent.change(within(pinRow).getByLabelText('Card PIN'), {
      target: { value: '4826' },
    });
    fireEvent.click(within(pinRow).getByRole('button', { name: 'Save' }));
    const showPinBtn = await waitFor(() =>
      within(detailsView).getByRole('button', { name: 'Show Card PIN' })
    );
    fireEvent.click(showPinBtn);
    expect(within(detailsView).getByText('4826')).toBeInTheDocument();

    // Test cancelling an individual pencil edit leaves original value intact
    fireEvent.click(within(detailsView).getByRole('button', { name: 'Edit IFSC Code' }));
    const ifscRow = within(detailsView).getByTestId('editable-field-ifscCode');
    fireEvent.change(within(ifscRow).getByRole('textbox', { name: 'IFSC Code' }), {
      target: { value: 'SBIN0009999' },
    });
    fireEvent.click(within(ifscRow).getByRole('button', { name: 'Cancel' }));
    expect(within(detailsView).getByText('SBIN0001234')).toBeInTheDocument();

    // Test saving an individual pencil edit updates the existing record
    fireEvent.click(within(detailsView).getByRole('button', { name: 'Edit IFSC Code' }));
    const ifscRowEdit = within(detailsView).getByTestId('editable-field-ifscCode');
    fireEvent.change(within(ifscRowEdit).getByRole('textbox', { name: 'IFSC Code' }), {
      target: { value: 'SBIN0004321' },
    });
    fireEvent.click(within(ifscRowEdit).getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(within(detailsView).getByText('SBIN0004321')).toBeInTheDocument();
    });
    expect(screen.getByTestId('total-account-count')).toHaveTextContent('1');

    // Add second account at same bank
    fireEvent.click(screen.getAllByRole('button', { name: /Add Bank Details/i })[0]);
    const dialog2 = screen.getByRole('dialog');
    fireEvent.change(within(dialog2).getByLabelText(/Bank Name/i), {
      target: { value: 'State Bank of India' },
    });
    fireEvent.change(within(dialog2).getByLabelText(/Bank URL/i), {
      target: { value: 'https://corporate.onlinesbi.sbi' },
    });
    fireEvent.change(within(dialog2).getByLabelText(/Account Number/i), {
      target: { value: '000555444333' },
    });
    fireEvent.change(within(dialog2).getByLabelText(/Account Type/i), {
      target: { value: 'Current' },
    });
    fireEvent.change(within(dialog2).getByLabelText(/Customer ID/i), {
      target: { value: '00777888' },
    });
    fireEvent.change(within(dialog2).getByLabelText(/IFSC Code/i), {
      target: { value: 'SBIN0008888' },
    });
    fireEvent.change(within(dialog2).getByLabelText(/User ID/i), {
      target: { value: 'sbi_corp_beta' },
    });
    fireEvent.change(within(dialog2).getByLabelText(/^Login Password/i), {
      target: { value: 'CorpLogin#1' },
    });
    fireEvent.change(within(dialog2).getByLabelText(/^Transaction Password/i), {
      target: { value: 'CorpTxn#2' },
    });
    fireEvent.click(within(dialog2).getByRole('button', { name: /Save Bank Details/i }));

    await waitFor(() => {
      expect(screen.getByTestId('total-account-count')).toHaveTextContent('2');
    });

    // Typing letters in search box displays matching suggestions immediately
    const searchInput = screen.getByLabelText(/Search saved banks/i);
    fireEvent.focus(searchInput);
    fireEvent.change(searchInput, { target: { value: 'SBIN0008' } });

    const suggestionsBox = screen.getByRole('listbox', { name: /Bank search suggestions/i });
    const suggestionOptions = within(suggestionsBox).getAllByRole('option');
    expect(suggestionOptions).toHaveLength(1);
    fireEvent.mouseDown(suggestionOptions[0]);

    await waitFor(() => {
      expect(screen.getByTestId('bank-details-view')).toHaveTextContent('SBIN0008888');
    });

    // Search by IFSC code returns only matching account
    fireEvent.change(searchInput, { target: { value: 'SBIN0004321' } });
    fireEvent.click(screen.getAllByRole('button', { name: /^Search$/i })[0]);

    const list = screen.getByRole('list', { name: /Bank accounts list/i });
    expect(within(list).getAllByRole('listitem')).toHaveLength(1);

    // View All Banks shows both accounts
    fireEvent.click(screen.getAllByRole('button', { name: /View All Banks/i })[0]);
    await waitFor(() => {
      const refreshedList = screen.getByRole('list', { name: /Bank accounts list/i });
      expect(within(refreshedList).getAllByRole('listitem')).toHaveLength(2);
    });

    // Locking vault hides decrypted details
    fireEvent.click(screen.getByRole('button', { name: /Lock Vault/i }));
    expect(screen.getByTestId('vault-lock-state')).toHaveTextContent('Locked');
    expect(screen.queryByTestId('bank-details-view')).not.toBeInTheDocument();

    // Regression check: wrong password fails cleanly, then correct password unlocks immediately
    fireEvent.click(screen.getAllByRole('button', { name: /Unlock Vault/i })[0]);
    const unlockDialog = screen.getByRole('dialog');
    fireEvent.change(within(unlockDialog).getByLabelText(/^Master Password$/i), {
      target: { value: 'WrongPassword#999' },
    });
    fireEvent.click(within(unlockDialog).getByRole('button', { name: /Unlock Vault/i }));

    await waitFor(() => {
      expect(within(unlockDialog).getByRole('alert')).toHaveTextContent(/Decryption failed/i);
    });
    expect(screen.getByTestId('vault-lock-state')).toHaveTextContent('Locked');

    fireEvent.change(within(unlockDialog).getByLabelText(/^Master Password$/i), {
      target: { value: 'VaultMasterPass#2026' },
    });
    fireEvent.click(within(unlockDialog).getByRole('button', { name: /Unlock Vault/i }));

    await waitFor(() => {
      expect(screen.getByTestId('vault-lock-state')).toHaveTextContent('Unlocked');
    });
    expect(screen.getByTestId('total-account-count')).toHaveTextContent('2');
  }, 30000);
});
