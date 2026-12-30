import React from 'react';
import { PageTitle } from '../layout/shell';
import { CatalogManager } from '../quotations/CatalogManager';

/** The one list of packages and prices (docs/QUOTATION_CART_AND_PROPOSALS.md): quotations, price versions of a lead and Product Pitch all read it. */
export const PackagesAndPrices: React.FC = () => (
  <div className="space-y-5">
    <PageTitle title="Packages and prices" subtitle="What Sales can offer, at which price, and the largest discount an employee may give." />
    <CatalogManager all />
  </div>
);
