import React, { useEffect } from 'react';
import { openWallet } from './walletEvents';

/**
 * "My Income" was merged into the Wallet (its earnings, balance and withdrawals were already there; its targets and monthly activity moved to the
 * Wallet's Incentives tab). An old My Income link or bookmark opens the Wallet instead.
 */
export const OpenWalletInstead: React.FC = () => {
  useEffect(() => { openWallet(); }, []);
  return (
    <p className="text-sm text-slate-600" role="status">
      My Income is now part of your Wallet.{' '}
      <button type="button" className="font-semibold text-indigo-700 underline" onClick={openWallet}>Open the Wallet</button>
    </p>
  );
};

export default OpenWalletInstead;
