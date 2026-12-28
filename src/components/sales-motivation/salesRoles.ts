import type { SalesMotivationRole } from '../../../shared/contracts';

/** The four Sales roles by name (apart from the screens, so that it can be used and tested without a browser). */
export const ROLE_LABEL: Record<SalesMotivationRole, string> = {
  TELECALLER: 'Telecaller', BUSINESS_ASSOCIATE: 'Business Associate', SALES_EXECUTIVE: 'Sales Executive', BUSINESS_PARTNER: 'Business Partner'
};
