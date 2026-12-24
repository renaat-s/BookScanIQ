/** Shown in the footer and the legal pages. Fill in the last two from the Companies House record; blank ones are not shown. */
export const COMPANY = {
  statement: "BookScanIQ is a product of Nanoclone Systems, the technology subsidiary of Nanoclone Life Sciences Ltd.",
  legalName: "Nanoclone Life Sciences Ltd.",
  number: "",
  address: "",
  email: "info@bookscaniq.com",
};

export const companyDetails = [
  COMPANY.number && `Company number ${COMPANY.number}`,
  COMPANY.address && `Registered office: ${COMPANY.address}`,
].filter(Boolean).join(". ");

/** Change this whenever the Terms or Privacy Policy change in a way people must agree to again. */
export const TERMS_VERSION = "2026-12-24";
export const TERMS_DATE = "24 December 2026";
