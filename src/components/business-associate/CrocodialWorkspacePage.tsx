import React from 'react';
import { CrocodialActivityPanel } from '../crocodial/CrocodialActivity';
import { CrocodialLeadsPanel } from '../crocodial/CrocodialLeads';

/**
 * The Crocodial workspace of a Sales employee: their own calling activity and their Crocodial leads, which used to sit on the Home page
 * (docs/superpowers/specs/2026-12-06-navigation-and-mobile-shell-design.md §5.3). The panels explain themselves when the person is not
 * connected to Crocodial yet, is waiting for approval or the integration is switched off, so the page is never just empty.
 * Demo figures here come from the CRM's own demo schedule, never from Crocodial.
 */
export const CrocodialWorkspacePage: React.FC<{ tab: 'calls' | 'leads'; showDemos?: boolean }> = ({ tab, showDemos = true }) =>
  tab === 'calls' ? <CrocodialActivityPanel title="My Crocodial activity" showDemos={showDemos} /> : <CrocodialLeadsPanel title="My Crocodial leads" hideWhenOff={false} />;
