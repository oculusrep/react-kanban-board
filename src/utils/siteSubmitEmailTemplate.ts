/**
 * Shared Site Submit Email Template Generator
 *
 * This utility generates the email template for site submit notifications.
 * Uses table-based HTML layout for professional appearance in email clients.
 * Supports user email signatures from the user_email_signature table.
 */

export interface PropertyUnitFile {
  name: string;
  sharedLink: string;
  /** Dropbox path, used to create the shared link on demand. */
  path?: string;
  /** Path inside the entity folder, shown in the composer's file picker. */
  label?: string;
}

/** The closing line shown above "Thanks!" unless the sender edits or clears it. */
export const DEFAULT_SITE_SUBMIT_CLOSING =
  'If this property is a pass, please reply with a brief reason. If you need more information or want to discuss further, let me know.';

const escapeHtml = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export interface ClientDemographicsEmailData {
  radii: number[];
  drive_times: number[];
  data: Record<string, number | null>;
  tapestry?: { code: string | null; name: string | null; description?: string | null; lifemodes?: string | null };
}

export interface SiteSubmitEmailData {
  siteSubmit: any;
  siteSubmitId: string; // ID of the site submit for portal deep link
  property: any;
  propertyUnit: any;
  contacts: any[];
  userData: any;
  propertyUnitFiles?: PropertyUnitFile[]; // Array of property unit files with shared links
  propertyFiles?: PropertyUnitFile[]; // Array of property-level files with shared links
  siteSubmitFiles?: PropertyUnitFile[]; // Site submit folder files with shared links
  dealFiles?: PropertyUnitFile[]; // Deal folder files with shared links
  /** Closing line above "Thanks!". Omitted → default text; empty string → no closing line. */
  closingMessage?: string;
  portalBaseUrl?: string; // Base URL for portal links (e.g., https://app.example.com)
  userSignatureHtml?: string; // User's saved email signature HTML
  clientDemographics?: ClientDemographicsEmailData | null; // Client-specific demographics from site_submit JSONB
}

// Oculus brand color palette
const COLORS = {
  primary: '#4A6B94',      // Steel Blue - buttons and links
  primaryDark: '#002147',  // Deep Midnight Blue - headers and emphasis
  headerBg: '#002147',     // Deep Midnight Blue - section headers
  rowEven: '#FFFFFF',      // Pure White - even rows
  rowOdd: '#f0f4f8',       // Very light blue-gray - odd rows (derived from brand)
  border: '#8FA9C8',       // Light Slate Blue - borders
  text: '#002147',         // Deep Midnight Blue - main text
  textMuted: '#4A6B94',    // Steel Blue - secondary text
  accent: '#4A6B94',       // Steel Blue - accents
};

export function generateSiteSubmitEmailTemplate(data: SiteSubmitEmailData): string {
  const { siteSubmit, siteSubmitId, property, propertyUnit, contacts, userData, propertyUnitFiles, propertyFiles, siteSubmitFiles, dealFiles, portalBaseUrl, userSignatureHtml, clientDemographics } = data;
  const closingMessage = data.closingMessage ?? DEFAULT_SITE_SUBMIT_CLOSING;

  // Helper: Format currency
  const formatCurrency = (value: number | null | undefined) => {
    if (!value) return null;
    return `$${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  };

  // Helper: Format number with commas
  const formatNumber = (value: number | null | undefined) => {
    if (!value) return null;
    return value.toLocaleString('en-US');
  };

  // Helper: Generate map link
  const getMapLink = () => {
    if (property?.map_link) return property.map_link;
    const lat = property?.verified_latitude || property?.latitude;
    const lng = property?.verified_longitude || property?.longitude;
    return (lat && lng) ? `https://www.google.com/maps?q=${lat},${lng}` : null;
  };

  // Helper: Generate alternating row style
  const getRowStyle = (index: number) => {
    const bgColor = index % 2 === 0 ? COLORS.rowEven : COLORS.rowOdd;
    return `background-color: ${bgColor};`;
  };

  // Contact names for greeting
  const contactNames = contacts && Array.isArray(contacts)
    ? contacts.map(c => c.first_name).filter(Boolean).join(', ')
    : 'Site Selectors';

  // Property name
  const propertyName = property?.property_name || 'N/A';

  // Build address
  const address = [property?.address, property?.city, property?.state, property?.zip].filter(Boolean).join(', ');

  // Determine size info. Prefer site_submit snapshot economics (the values the
  // client was actually shown / negotiated against); fall back to property /
  // property_unit for older records where the snapshot may not be backfilled.
  let sizeInfo = '';
  if (siteSubmit?.available_sqft) {
    sizeInfo = `${formatNumber(siteSubmit.available_sqft)} SF`;
  } else if (propertyUnit?.sqft) {
    sizeInfo = `${formatNumber(propertyUnit.sqft)} SF`;
  } else if (property?.available_sqft) {
    sizeInfo = `${formatNumber(property.available_sqft)} SF`;
  } else if (siteSubmit?.acres || property?.acres) {
    const acresVal = siteSubmit?.acres ?? property?.acres;
    sizeInfo = `${acresVal} Acres`;
    const buildingSqft = siteSubmit?.building_sqft ?? property?.building_sqft;
    if (buildingSqft) {
      sizeInfo += ` (${formatNumber(buildingSqft)} SF building)`;
    }
  }

  // Determine pricing info — site_submit snapshot first, then property/unit.
  let pricingLabel = '';
  let pricingValue = '';
  if (siteSubmit?.rent_psf) {
    pricingLabel = 'Base Rent';
    pricingValue = formatCurrency(siteSubmit.rent_psf) || '';
  } else if (propertyUnit?.rent) {
    pricingLabel = 'Base Rent';
    pricingValue = formatCurrency(propertyUnit.rent) || '';
  } else if (property?.rent_psf) {
    pricingLabel = 'Base Rent';
    pricingValue = formatCurrency(property.rent_psf) || '';
  } else if (siteSubmit?.asking_lease_price ?? property?.asking_lease_price) {
    pricingLabel = 'Ground Lease';
    pricingValue = formatCurrency(siteSubmit?.asking_lease_price ?? property?.asking_lease_price) || '';
  } else if (siteSubmit?.asking_purchase_price ?? property?.asking_purchase_price) {
    pricingLabel = 'Purchase Price';
    pricingValue = formatCurrency(siteSubmit?.asking_purchase_price ?? property?.asking_purchase_price) || '';
  }

  // NNN info — site_submit snapshot first.
  let nnnValue = '';
  if (siteSubmit?.nnn_psf) {
    nnnValue = formatCurrency(siteSubmit.nnn_psf) || '';
  } else if (propertyUnit?.nnn) {
    nnnValue = formatCurrency(propertyUnit.nnn) || '';
  } else if (property?.nnn_psf) {
    nnnValue = formatCurrency(property.nnn_psf) || '';
  }

  // Map link
  const mapLink = getMapLink();

  // Portal link
  const portalLink = (portalBaseUrl && siteSubmitId) ? `${portalBaseUrl}/portal/map?selected=${siteSubmitId}` : null;

  // Build property details rows with zebra striping
  const propertyRowsData: { label: string; value: string }[] = [];
  propertyRowsData.push({ label: 'Property Name', value: propertyName });
  if (address) propertyRowsData.push({ label: 'Address', value: address });
  if (propertyUnit?.property_unit_name) propertyRowsData.push({ label: 'Unit', value: propertyUnit.property_unit_name });
  if (property?.trade_area) propertyRowsData.push({ label: 'Trade Area', value: property.trade_area });
  if (sizeInfo) propertyRowsData.push({ label: 'Size', value: sizeInfo });
  if (pricingValue) propertyRowsData.push({ label: pricingLabel, value: pricingValue });
  if (nnnValue) propertyRowsData.push({ label: 'NNN', value: nnnValue });
  if (siteSubmit.delivery_timeframe) propertyRowsData.push({ label: 'Delivery', value: siteSubmit.delivery_timeframe });

  const propertyRows = propertyRowsData.map((row, idx) =>
    `<tr style="${getRowStyle(idx)}">
      <td style="padding: 10px 16px; font-weight: 600; color: ${COLORS.textMuted}; width: 35%; border-bottom: 1px solid ${COLORS.border};">${row.label}</td>
      <td style="padding: 10px 16px; color: ${COLORS.text}; border-bottom: 1px solid ${COLORS.border};">${row.value}</td>
    </tr>`
  ).join('');

  // Build demographics table in grid format (like the View All modal)
  // Helper to format cell value or show dash
  const cell = (value: number | null | undefined, formatter: (v: number) => string = (v) => formatNumber(v) || '-') => {
    if (value == null) return '-';
    return formatter(value);
  };

  // Cell style for compact display
  const cellStyle = `padding: 6px 8px; font-size: 11px; text-align: right; border-bottom: 1px solid #e5e7eb;`;
  const labelCellStyle = `padding: 6px 8px; font-size: 11px; color: ${COLORS.textMuted}; border-bottom: 1px solid #e5e7eb;`;

  // Determine tapestry source and column count
  const tapestryCode = clientDemographics?.tapestry?.code || property?.tapestry_segment_code;
  const tapestryName = clientDemographics?.tapestry?.name || property?.tapestry_segment_name;
  const tapestryLifemodes = clientDemographics?.tapestry?.lifemodes || property?.tapestry_lifemodes;

  // Build dynamic column definitions
  const demoColumns: { key: string; header: string }[] = [];
  if (clientDemographics) {
    for (const r of clientDemographics.radii) {
      demoColumns.push({ key: `${r}_mile`, header: `${r} Mi` });
    }
    for (const t of clientDemographics.drive_times) {
      demoColumns.push({ key: `${t}min_drive`, header: `${t}-Min` });
    }
  } else {
    demoColumns.push({ key: '1_mile', header: '1 Mile' });
    demoColumns.push({ key: '3_mile', header: '3 Mile' });
    demoColumns.push({ key: '5_mile', header: '5 Mile' });
    demoColumns.push({ key: '10min_drive', header: '10-Min' });
  }

  const totalCols = demoColumns.length + 1; // +1 for the metric label column

  // Build Tapestry segment card if available
  let tapestryHtml = '';
  if (tapestryCode && tapestryName) {
    tapestryHtml = `
      <tr>
        <td colspan="${totalCols}" style="padding: 8px 10px; background-color: #f8fafc; border: 1px solid ${COLORS.border};">
          <table cellpadding="0" cellspacing="0" style="width: 100%;">
            <tr>
              <td style="width: 40px; vertical-align: top;">
                <div style="width: 36px; height: 36px; background-color: ${COLORS.primaryDark}; color: #ffffff; font-weight: bold; font-size: 12px; text-align: center; line-height: 36px; border-radius: 4px;">
                  ${tapestryCode}
                </div>
              </td>
              <td style="padding-left: 10px; vertical-align: top;">
                <div style="font-weight: 600; font-size: 12px; color: ${COLORS.text};">${tapestryName}</div>
                ${tapestryLifemodes ? `<div style="font-size: 11px; color: ${COLORS.textMuted};">${tapestryLifemodes}</div>` : ''}
              </td>
            </tr>
          </table>
        </td>
      </tr>
    `;
  }

  // Build demographics grid rows dynamically
  const demoGridRows: string[] = [];

  // Helper to get a value from either client demographics JSONB or property fields
  const getDemoValue = (prefix: string, colKey: string): number | null | undefined => {
    if (clientDemographics) {
      return clientDemographics.data[`${prefix}_${colKey}`] as number | null | undefined;
    }
    // Fall back to property fields (handling legacy field names)
    const propKey = `${prefix}_${colKey}`;
    return property?.[propKey] as number | null | undefined;
  };

  // Metric definitions
  const metrics: { label: string; prefix: string; formatter: (v: number) => string }[] = [
    { label: 'Population', prefix: 'pop', formatter: (v) => formatNumber(v) || '-' },
    { label: 'Households', prefix: 'households', formatter: (v) => formatNumber(v) || '-' },
    { label: 'Daytime Pop', prefix: 'daytime_pop', formatter: (v) => formatNumber(v) || '-' },
    { label: 'Employees', prefix: 'employees', formatter: (v) => formatNumber(v) || '-' },
    { label: 'Avg HH Income', prefix: 'hh_income_avg', formatter: (v) => formatCurrency(v) || '-' },
    { label: 'Median HH Income', prefix: 'hh_income_median', formatter: (v) => formatCurrency(v) || '-' },
    { label: 'Median Age', prefix: 'median_age', formatter: (v) => v != null ? v.toFixed(1) : '-' },
  ];

  metrics.forEach((metric, metricIdx) => {
    // Check if any column has data for this metric
    const hasData = demoColumns.some(col => getDemoValue(metric.prefix, col.key) != null);
    if (!hasData) return;

    const bgColor = metricIdx % 2 === 0 ? '#ffffff' : '#f9fafb';
    const cells = demoColumns.map(col => {
      const value = getDemoValue(metric.prefix, col.key);
      return `<td style="${cellStyle}">${cell(value as number | null, metric.formatter)}</td>`;
    }).join('');

    demoGridRows.push(`<tr style="background-color: ${bgColor};">
      <td style="${labelCellStyle}">${metric.label}</td>
      ${cells}
    </tr>`);
  });

  // Traffic counts row (separate section since not radius-based)
  let trafficRow = '';
  if (property?.traffic_count != null || property?.traffic_count_2nd != null || property?.total_traffic != null) {
    const trafficParts: string[] = [];
    if (property?.traffic_count != null) trafficParts.push(`Primary: ${formatNumber(property.traffic_count)}`);
    if (property?.traffic_count_2nd != null) trafficParts.push(`Secondary: ${formatNumber(property.traffic_count_2nd)}`);
    if (property?.total_traffic != null) trafficParts.push(`Total: ${formatNumber(property.total_traffic)}`);
    trafficRow = `<tr style="background-color: #f9fafb;">
      <td style="${labelCellStyle}">Traffic Count</td>
      <td colspan="${demoColumns.length}" style="${cellStyle} text-align: left;">${trafficParts.join(' &nbsp;|&nbsp; ')}</td>
    </tr>`;
  }

  const demoRows = demoGridRows.join('') + trafficRow;

  // Build supporting documents
  const docLinks: string[] = [];
  const hasPropertyUnitFiles = propertyUnitFiles && propertyUnitFiles.length > 0;
  const hasPropertyFiles = propertyFiles && propertyFiles.length > 0;

  if (hasPropertyFiles) {
    propertyFiles!.forEach(file => {
      docLinks.push(`<a href="${file.sharedLink}" style="color: ${COLORS.primary}; text-decoration: none; font-weight: 500;">${file.name}</a>`);
    });
  }
  if (property?.marketing_materials) {
    docLinks.push(`<a href="${property.marketing_materials}" style="color: ${COLORS.primary}; text-decoration: none; font-weight: 500;">Marketing Materials</a>`);
  }
  if (property?.site_plan) {
    docLinks.push(`<a href="${property.site_plan}" style="color: ${COLORS.primary}; text-decoration: none; font-weight: 500;">Site Plan</a>`);
  }
  if (property?.demographics) {
    docLinks.push(`<a href="${property.demographics}" style="color: ${COLORS.primary}; text-decoration: none; font-weight: 500;">Demographics Report</a>`);
  }
  if (hasPropertyUnitFiles) {
    propertyUnitFiles!.forEach(file => {
      docLinks.push(`<a href="${file.sharedLink}" style="color: ${COLORS.primary}; text-decoration: none; font-weight: 500;">${file.name}</a>`);
    });
  }
  [...(siteSubmitFiles || []), ...(dealFiles || [])]
    .filter(file => file.sharedLink)
    .forEach(file => {
      docLinks.push(`<a href="${file.sharedLink}" style="color: ${COLORS.primary}; text-decoration: none; font-weight: 500;">${file.name}</a>`);
    });

  // Button style for CTA buttons (single-line for email client compatibility)
  const buttonStyle = `display: inline-block; padding: 12px 24px; background-color: ${COLORS.primary}; color: #ffffff; text-decoration: none; border-radius: 6px; font-weight: 600; font-size: 14px; margin-right: 12px; margin-bottom: 8px;`;

  // Section header style (solid color instead of gradient for email compatibility)
  const sectionHeaderStyle = `padding: 14px 16px; background-color: ${COLORS.headerBg}; color: #ffffff; font-weight: 700; font-size: 13px; text-transform: uppercase; letter-spacing: 0.5px;`;

  // Table wrapper style - note: border-radius has limited support, using border instead
  // Max-width of 600px is standard for email templates to avoid overly wide layouts
  const tableWrapperStyle = `border: 2px solid ${COLORS.headerBg}; margin-bottom: 24px; max-width: 600px;`;

  // Start building email
  let emailHtml = '';

  // Greeting
  emailHtml += `<p style="font-size: 15px; color: ${COLORS.text}; margin-bottom: 8px;">${contactNames},</p>`;
  emailHtml += `<p style="font-size: 15px; color: ${COLORS.text}; margin-bottom: 24px;">Please find below a new site for your review. Your feedback is appreciated.</p>`;

  // Property Header Banner (solid color for email compatibility)
  emailHtml += `<table style="width: 100%; max-width: 600px; margin-bottom: 24px;" cellpadding="0" cellspacing="0"><tr><td style="background-color: ${COLORS.headerBg}; padding: 20px 24px; border-radius: 8px;"><h1 style="margin: 0; font-size: 22px; font-weight: 700; color: #ffffff;">${propertyName}</h1>${address ? `<p style="margin: 6px 0 0 0; font-size: 14px; color: #8FA9C8;">${address}</p>` : ''}</td></tr></table>`;

  // Quick Action Buttons - using table-based buttons for better email compatibility
  if (mapLink || portalLink) {
    emailHtml += `<table style="width: 100%; margin-bottom: 24px;" cellpadding="0" cellspacing="0"><tr><td>`;
    if (mapLink) {
      emailHtml += `<table cellpadding="0" cellspacing="0" style="display: inline-block; margin-right: 12px; margin-bottom: 8px;"><tr><td style="background-color: ${COLORS.primary}; border-radius: 6px; padding: 12px 24px;"><a href="${mapLink}" style="color: #ffffff; text-decoration: none; font-weight: 600; font-size: 14px;">📍 View on Map</a></td></tr></table>`;
    }
    if (portalLink) {
      emailHtml += `<table cellpadding="0" cellspacing="0" style="display: inline-block; margin-right: 12px; margin-bottom: 8px;"><tr><td style="background-color: ${COLORS.primary}; border-radius: 6px; padding: 12px 24px;"><a href="${portalLink}" style="color: #ffffff; text-decoration: none; font-weight: 600; font-size: 14px;">🌐 View in Portal</a></td></tr></table>`;
    }
    emailHtml += `</td></tr></table>`;
  }

  // Property Details Table
  emailHtml += `<table style="${tableWrapperStyle} width: 100%; border-collapse: collapse;" cellpadding="0" cellspacing="0">`;
  emailHtml += `<tr><td colspan="2" style="${sectionHeaderStyle}">Property Details</td></tr>`;
  emailHtml += propertyRows;
  emailHtml += `</table>`;

  // Demographics Table (if data exists) - grid format with columns for each radius
  if (demoGridRows.length > 0 || tapestryHtml || trafficRow) {
    emailHtml += `<table style="${tableWrapperStyle} width: 100%; border-collapse: collapse;" cellpadding="0" cellspacing="0">`;
    emailHtml += `<tr><td colspan="${totalCols}" style="${sectionHeaderStyle}">Demographics</td></tr>`;
    // Tapestry segment card
    emailHtml += tapestryHtml;
    // Column headers (dynamic based on configured radii/drive times)
    if (demoGridRows.length > 0) {
      const headerStyle = `padding: 6px 8px; font-size: 10px; font-weight: 600; color: ${COLORS.textMuted}; border-bottom: 2px solid #e5e7eb; text-align: right;`;
      const headerCells = demoColumns.map(col => `<td style="${headerStyle}">${col.header}</td>`).join('');
      emailHtml += `<tr style="background-color: #f9fafb;">
        <td style="${headerStyle} text-align: left;">Metric</td>
        ${headerCells}
      </tr>`;
    }
    emailHtml += demoRows;
    emailHtml += `</table>`;
  }

  // Supporting Documents
  if (docLinks.length > 0) {
    emailHtml += `<table style="${tableWrapperStyle} width: 100%; border-collapse: collapse;" cellpadding="0" cellspacing="0">`;
    emailHtml += `<tr><td style="${sectionHeaderStyle}">Supporting Documents</td></tr>`;
    emailHtml += `<tr><td style="padding: 16px; background-color: ${COLORS.rowEven}; line-height: 2;">`;
    docLinks.forEach((link, idx) => {
      emailHtml += `<span style="display: inline-block; margin-right: 8px;">📄</span>${link}`;
      if (idx < docLinks.length - 1) emailHtml += `<br>`;
    });
    emailHtml += `</td></tr></table>`;
  }

  // Site Notes
  if (siteSubmit.notes) {
    emailHtml += `<table style="${tableWrapperStyle} width: 100%; border-collapse: collapse;" cellpadding="0" cellspacing="0">`;
    emailHtml += `<tr><td style="${sectionHeaderStyle}">Site Notes</td></tr>`;
    emailHtml += `<tr><td style="padding: 16px; background-color: ${COLORS.rowEven}; color: ${COLORS.text}; line-height: 1.6;">${siteSubmit.notes.replace(/\n/g, '<br>')}</td></tr>`;
    emailHtml += `</table>`;
  }

  // Competitor Data
  if (siteSubmit.competitor_data) {
    emailHtml += `<table style="${tableWrapperStyle} width: 100%; border-collapse: collapse;" cellpadding="0" cellspacing="0">`;
    emailHtml += `<tr><td style="${sectionHeaderStyle}">Competitor Information</td></tr>`;
    emailHtml += `<tr><td style="padding: 16px; background-color: ${COLORS.rowEven}; color: ${COLORS.text}; line-height: 1.6;">${siteSubmit.competitor_data.replace(/\n/g, '<br>')}</td></tr>`;
    emailHtml += `</table>`;
  }

  // Divider before closing
  emailHtml += `<hr style="border: none; border-top: 1px solid ${COLORS.border}; margin: 20px 0 16px 0;">`;

  // Closing message
  if (closingMessage.trim()) {
    emailHtml += `<p style="font-size: 15px; color: ${COLORS.text}; margin-bottom: 4px;">${escapeHtml(closingMessage.trim()).replace(/\n/g, '<br>')}</p>`;
  }
  emailHtml += `<p style="font-size: 15px; color: ${COLORS.text}; margin-bottom: 12px;">Thanks!</p>`;

  // Signature
  if (userSignatureHtml) {
    // Process user signature to tighten line spacing for email clients
    // Gmail and other clients add default paragraph margins, so we need to override
    const processedSignature = userSignatureHtml
      // Add tight margins and line-height to paragraphs
      .replace(/<p>/gi, '<p style="margin: 0 0 4px 0; line-height: 1.4;">')
      .replace(/<p style="/gi, '<p style="margin: 0 0 4px 0; line-height: 1.4; ')
      // Handle divs similarly
      .replace(/<div>/gi, '<div style="margin: 0; line-height: 1.4;">')
      .replace(/<div style="/gi, '<div style="margin: 0; line-height: 1.4; ');
    emailHtml += processedSignature;
  } else {
    // Fallback signature using userData
    emailHtml += `<p style="font-size: 14px; color: ${COLORS.text};"><strong>${userData?.first_name || ''} ${userData?.last_name || ''}</strong><br>`;
    emailHtml += `<span style="color: ${COLORS.textMuted};">${userData?.email || ''}</span>`;
    if (userData?.mobile_phone) {
      emailHtml += `<br><span style="color: ${COLORS.textMuted};">M: ${userData.mobile_phone}</span>`;
    }
    emailHtml += `</p>`;
  }

  return emailHtml;
}
