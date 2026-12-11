import React, { useState, useEffect, useMemo } from 'react';
import { generateSiteSubmitEmailTemplate, PropertyUnitFile, DEFAULT_SITE_SUBMIT_CLOSING } from '../utils/siteSubmitEmailTemplate';
import { ensureSharedLink } from '../utils/siteSubmitEmailFiles';
import { supabase } from '../lib/supabaseClient';

/** Always CC'd by default. The sender can still remove it. */
const ALWAYS_CC = ['mike@oculusrep.com'];

interface Contact {
  id: string;
  first_name: string | null;
  last_name: string | null;
  email: string;
}

// Email template data for regeneration
export interface EmailTemplateData {
  siteSubmit: any;
  siteSubmitId: string;
  property: any;
  propertyUnit: any;
  contacts: any[];
  userData: any;
  portalBaseUrl: string;
  userSignatureHtml?: string;
  clientDemographics?: Record<string, unknown> | null;
}

// Available files that can be selected/deselected
export interface AvailableFiles {
  propertyUnitFiles: PropertyUnitFile[];
  propertyFiles: PropertyUnitFile[];
  // Linked lazily: no shared link exists until the user selects the file.
  siteSubmitFiles?: PropertyUnitFile[];
  dealFiles?: PropertyUnitFile[];
  marketingMaterials?: string;
  sitePlan?: string;
  demographics?: string;
}

interface EmailComposerModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSend: (data: EmailData) => Promise<void>;
  defaultSubject: string;
  defaultBody: string;
  defaultRecipients: Contact[];
  siteSubmitName: string;
  // Optional: for file selection feature
  templateData?: EmailTemplateData;
  availableFiles?: AvailableFiles;
}

export interface Attachment {
  filename: string;
  content: string; // Base64 encoded
  content_type: string;
}

export interface EmailData {
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  htmlBody: string;
  attachments?: Attachment[];
}

const EmailComposerModal: React.FC<EmailComposerModalProps> = ({
  isOpen,
  onClose,
  onSend,
  defaultSubject,
  defaultBody,
  defaultRecipients,
  siteSubmitName,
  templateData,
  availableFiles,
}) => {
  const [toRecipients, setToRecipients] = useState<string[]>([]);
  const [ccRecipients, setCcRecipients] = useState<string[]>(ALWAYS_CC);
  const [bccRecipients, setBccRecipients] = useState<string[]>([]);
  const [subject, setSubject] = useState('');
  const [customNote, setCustomNote] = useState('');
  const [sending, setSending] = useState(false);
  const [attachments, setAttachments] = useState<Attachment[]>([]);

  // File selection state - track which files are selected (all selected by default)
  const [selectedPropertyUnitFiles, setSelectedPropertyUnitFiles] = useState<Set<string>>(new Set());
  const [selectedPropertyFiles, setSelectedPropertyFiles] = useState<Set<string>>(new Set());
  const [includeMarketingMaterials, setIncludeMarketingMaterials] = useState(true);
  const [includeSitePlan, setIncludeSitePlan] = useState(true);
  const [includeDemographics, setIncludeDemographics] = useState(true);
  // Site submit / deal files: keyed by Dropbox path, unselected by default.
  const [selectedSiteSubmitFiles, setSelectedSiteSubmitFiles] = useState<Set<string>>(new Set());
  const [selectedDealFiles, setSelectedDealFiles] = useState<Set<string>>(new Set());
  const [sharedLinks, setSharedLinks] = useState<Record<string, string>>({});
  const [linkingPaths, setLinkingPaths] = useState<Set<string>>(new Set());
  const [closingMessage, setClosingMessage] = useState(DEFAULT_SITE_SUBMIT_CLOSING);

  // Reset state when modal opens
  useEffect(() => {
    if (isOpen) {
      setToRecipients(defaultRecipients && Array.isArray(defaultRecipients) ? defaultRecipients.map(c => c.email) : []);
      setCcRecipients(ALWAYS_CC);
      setBccRecipients([]);
      setSubject(defaultSubject);
      setCustomNote('');
      setAttachments([]);
      setClosingMessage(DEFAULT_SITE_SUBMIT_CLOSING);
      setSelectedSiteSubmitFiles(new Set());
      setSelectedDealFiles(new Set());
      setSharedLinks({});
      setLinkingPaths(new Set());

      // Initialize file selections - all files selected by default
      if (availableFiles) {
        setSelectedPropertyUnitFiles(new Set(availableFiles.propertyUnitFiles.map(f => f.name)));
        setSelectedPropertyFiles(new Set(availableFiles.propertyFiles.map(f => f.name)));
        setIncludeMarketingMaterials(!!availableFiles.marketingMaterials);
        setIncludeSitePlan(!!availableFiles.sitePlan);
        setIncludeDemographics(!!availableFiles.demographics);
      }
    }
  }, [isOpen, defaultRecipients, defaultSubject, availableFiles]);

  // Team CC: Arty is added only when he's on the deal team for this site submit's deal or
  // client (site_submit_team_cc, the deal-team visibility rule evaluated for him).
  const teamCcSiteSubmitId = templateData?.siteSubmitId;
  useEffect(() => {
    if (!isOpen || !teamCcSiteSubmitId) return;
    let cancelled = false;
    supabase
      .rpc('site_submit_team_cc', { p_site_submit_id: teamCcSiteSubmitId })
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) {
          console.error('site_submit_team_cc failed:', error);
          return;
        }
        const extra = (data as string[] | null) ?? [];
        if (extra.length) setCcRecipients((prev) => [...prev, ...extra.filter((e) => !prev.includes(e))]);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, teamCcSiteSubmitId, defaultRecipients, defaultSubject, availableFiles]);

  const handleAddRecipient = (type: 'to' | 'cc' | 'bcc', email: string) => {
    const trimmedEmail = email.trim();
    if (!trimmedEmail || !isValidEmail(trimmedEmail)) return;

    if (type === 'to' && !toRecipients.includes(trimmedEmail)) {
      setToRecipients([...toRecipients, trimmedEmail]);
    } else if (type === 'cc' && !ccRecipients.includes(trimmedEmail)) {
      setCcRecipients([...ccRecipients, trimmedEmail]);
    } else if (type === 'bcc' && !bccRecipients.includes(trimmedEmail)) {
      setBccRecipients([...bccRecipients, trimmedEmail]);
    }
  };

  const handleRemoveRecipient = (type: 'to' | 'cc' | 'bcc', email: string) => {
    if (type === 'to') {
      setToRecipients(toRecipients.filter(e => e !== email));
    } else if (type === 'cc') {
      setCcRecipients(ccRecipients.filter(e => e !== email));
    } else if (type === 'bcc') {
      setBccRecipients(bccRecipients.filter(e => e !== email));
    }
  };

  const isValidEmail = (email: string): boolean => {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
  };

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    const newAttachments: Attachment[] = [];
    const maxSize = 40 * 1024 * 1024; // 40MB limit for Gmail

    for (let i = 0; i < files.length; i++) {
      const file = files[i];

      if (file.size > maxSize) {
        alert(`File ${file.name} is too large. Maximum size is 40MB.`);
        continue;
      }

      try {
        const base64 = await fileToBase64(file);
        newAttachments.push({
          filename: file.name,
          content: base64,
          content_type: file.type || 'application/octet-stream',
        });
      } catch (error) {
        console.error(`Error reading file ${file.name}:`, error);
        alert(`Failed to read file ${file.name}`);
      }
    }

    setAttachments([...attachments, ...newAttachments]);
    // Reset input so same file can be selected again
    e.target.value = '';
  };

  const fileToBase64 = (file: File): Promise<string> => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string') {
          // Remove data URL prefix to get just the base64 string
          const base64 = reader.result.split(',')[1];
          resolve(base64);
        } else {
          reject(new Error('Failed to read file as base64'));
        }
      };
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  };

  const handleRemoveAttachment = (index: number) => {
    setAttachments(attachments.filter((_, i) => i !== index));
  };

  const formatFileSize = (bytes: number): string => {
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(2) + ' KB';
    return (bytes / (1024 * 1024)).toFixed(2) + ' MB';
  };

  // Generate email body based on selected files
  const generatedEmailBody = useMemo(() => {
    // If we have template data, regenerate the email with selected files
    if (templateData && availableFiles) {
      // Filter files based on selection
      const filteredPropertyUnitFiles = availableFiles.propertyUnitFiles.filter(
        f => selectedPropertyUnitFiles.has(f.name)
      );
      const filteredPropertyFiles = availableFiles.propertyFiles.filter(
        f => selectedPropertyFiles.has(f.name)
      );

      // Create a modified property object with filtered static URLs
      const modifiedProperty = {
        ...templateData.property,
        marketing_materials: includeMarketingMaterials ? templateData.property?.marketing_materials : null,
        site_plan: includeSitePlan ? templateData.property?.site_plan : null,
        demographics: includeDemographics ? templateData.property?.demographics : null,
      };

      const withLinks = (files: PropertyUnitFile[] | undefined, selected: Set<string>) =>
        (files || [])
          .filter(f => f.path && selected.has(f.path) && sharedLinks[f.path])
          .map(f => ({ ...f, sharedLink: sharedLinks[f.path!] }));

      return generateSiteSubmitEmailTemplate({
        siteSubmit: templateData.siteSubmit,
        siteSubmitId: templateData.siteSubmitId,
        property: modifiedProperty,
        propertyUnit: templateData.propertyUnit,
        contacts: templateData.contacts,
        userData: templateData.userData,
        propertyUnitFiles: filteredPropertyUnitFiles,
        propertyFiles: filteredPropertyFiles,
        siteSubmitFiles: withLinks(availableFiles.siteSubmitFiles, selectedSiteSubmitFiles),
        dealFiles: withLinks(availableFiles.dealFiles, selectedDealFiles),
        closingMessage,
        portalBaseUrl: templateData.portalBaseUrl,
        userSignatureHtml: templateData.userSignatureHtml,
        clientDemographics: templateData.clientDemographics as any,
      });
    }
    // Fall back to default body if no template data
    return defaultBody;
  }, [
    templateData,
    availableFiles,
    selectedPropertyUnitFiles,
    selectedPropertyFiles,
    includeMarketingMaterials,
    includeSitePlan,
    includeDemographics,
    selectedSiteSubmitFiles,
    selectedDealFiles,
    sharedLinks,
    closingMessage,
    defaultBody,
  ]);

  // Build final HTML body with custom note inserted after greeting
  const getFinalHtmlBody = (): string => {
    const baseBody = generatedEmailBody;

    if (!customNote.trim()) {
      return baseBody;
    }

    // Find the greeting paragraph that ends with "Your feedback is appreciated."
    // Insert custom note right after it (before the Property Header Banner)
    const greetingEndPattern = /(<p[^>]*>Please find below a new site for your review\. Your feedback is appreciated\.<\/p>)/i;
    const match = baseBody.match(greetingEndPattern);

    // customNote is rendered into HTML; the replacement function form prevents
    // any $ sequences in user input from being interpreted as $1/$&/etc.
    const escapedNote = customNote.replace(/\n/g, () => '<br>');

    if (match) {
      const noteHtml = `<div style="margin-top: 16px; margin-bottom: 24px; max-width: 600px;"><p style="font-size: 12px; font-weight: 600; color: #4A6B94; text-transform: uppercase; letter-spacing: 0.5px; margin: 0 0 8px 0;">Broker Commentary</p><p style="font-size: 15px; color: #002147; margin: 0; line-height: 1.6;">${escapedNote}</p></div>`;
      return baseBody.replace(greetingEndPattern, (matched) => `${matched}${noteHtml}`);
    }

    // Fallback: prepend to top if greeting not found
    const noteHtml = `<div style="margin-bottom: 16px; max-width: 600px;"><p style="font-size: 12px; font-weight: 600; color: #4A6B94; text-transform: uppercase; letter-spacing: 0.5px; margin: 0 0 8px 0;">Broker Commentary</p><p style="font-size: 15px; color: #002147; margin: 0; line-height: 1.6;">${escapedNote}</p></div>`;
    return noteHtml + baseBody;
  };

  // Toggle file selection helpers
  const togglePropertyUnitFile = (fileName: string) => {
    const newSet = new Set(selectedPropertyUnitFiles);
    if (newSet.has(fileName)) {
      newSet.delete(fileName);
    } else {
      newSet.add(fileName);
    }
    setSelectedPropertyUnitFiles(newSet);
  };

  const togglePropertyFile = (fileName: string) => {
    const newSet = new Set(selectedPropertyFiles);
    if (newSet.has(fileName)) {
      newSet.delete(fileName);
    } else {
      newSet.add(fileName);
    }
    setSelectedPropertyFiles(newSet);
  };

  // Site submit / deal files: create the Dropbox shared link only when the file is selected.
  const toggleLinkedFile = async (
    file: PropertyUnitFile,
    selected: Set<string>,
    setSelected: (s: Set<string>) => void,
  ) => {
    const path = file.path;
    if (!path) return;
    if (selected.has(path)) {
      const next = new Set(selected);
      next.delete(path);
      setSelected(next);
      return;
    }
    setSelected(new Set(selected).add(path));
    if (sharedLinks[path]) return;
    setLinkingPaths(prev => new Set(prev).add(path));
    try {
      const link = await ensureSharedLink(file);
      setSharedLinks(prev => ({ ...prev, [path]: link }));
    } catch (error) {
      console.error(`Failed to get shared link for ${file.name}:`, error);
      alert(`Could not create a Dropbox link for ${file.name}.`);
      setSelected(new Set([...selected].filter(p => p !== path)));
    } finally {
      setLinkingPaths(prev => {
        const next = new Set(prev);
        next.delete(path);
        return next;
      });
    }
  };

  // Check if any files are available for selection
  const hasSelectableFiles = availableFiles && (
    availableFiles.propertyUnitFiles.length > 0 ||
    availableFiles.propertyFiles.length > 0 ||
    (availableFiles.siteSubmitFiles?.length ?? 0) > 0 ||
    (availableFiles.dealFiles?.length ?? 0) > 0 ||
    availableFiles.marketingMaterials ||
    availableFiles.sitePlan ||
    availableFiles.demographics
  );

  const handleSend = async () => {
    if (toRecipients.length === 0) {
      alert('Please add at least one recipient');
      return;
    }

    if (!subject.trim()) {
      alert('Please enter a subject line');
      return;
    }

    if (linkingPaths.size > 0) {
      alert('Still creating Dropbox links for the selected files — try again in a moment.');
      return;
    }

    setSending(true);
    try {
      await onSend({
        to: toRecipients,
        cc: ccRecipients,
        bcc: bccRecipients,
        subject,
        htmlBody: getFinalHtmlBody(),
        attachments: attachments.length > 0 ? attachments : undefined,
      });
    } catch (error) {
      console.error('Error sending email:', error);
    } finally {
      setSending(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[100] overflow-y-auto">
      <div className="flex items-center justify-center min-h-screen px-4 pt-4 pb-20 text-center sm:block sm:p-0">
        {/* Background overlay */}
        <div
          className="fixed inset-0 transition-opacity bg-gray-500 bg-opacity-75"
          onClick={onClose}
        ></div>

        {/* Modal panel */}
        <div className="inline-block align-bottom bg-white rounded-lg text-left overflow-visible shadow-xl transform transition-all sm:my-8 sm:align-middle sm:max-w-4xl sm:w-full">
          {/* Header */}
          <div className="bg-white px-6 py-4 border-b border-gray-200">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-medium text-gray-900">
                Email Site Selectors - {siteSubmitName}
              </h3>
              <button
                onClick={onClose}
                className="text-gray-400 hover:text-gray-500"
              >
                <svg className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>
          </div>

          {/* Email Composer */}
          <div className="bg-white px-6 py-4 max-h-[70vh] overflow-y-auto">
            {/* To Field */}
            <RecipientField
              label="To"
              recipients={toRecipients}
              onAdd={(email) => handleAddRecipient('to', email)}
              onRemove={(email) => handleRemoveRecipient('to', email)}
            />

            {/* CC Field */}
            <RecipientField
              label="Cc"
              recipients={ccRecipients}
              onAdd={(email) => handleAddRecipient('cc', email)}
              onRemove={(email) => handleRemoveRecipient('cc', email)}
            />

            {/* BCC Field */}
            <RecipientField
              label="Bcc"
              recipients={bccRecipients}
              onAdd={(email) => handleAddRecipient('bcc', email)}
              onRemove={(email) => handleRemoveRecipient('bcc', email)}
            />

            {/* Subject */}
            <div className="mb-4">
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Subject
              </label>
              <input
                type="text"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                className="block w-full rounded-md border-gray-300 shadow-sm focus:border-blue-500 focus:ring-blue-500 text-sm"
                placeholder="Email subject..."
              />
            </div>

            {/* Supporting Documents Selection */}
            {hasSelectableFiles && (
              <div className="mb-4">
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Supporting Documents <span className="text-gray-400 font-normal">(select which to include as links)</span>
                </label>
                <div className="border border-gray-300 rounded-md p-3 bg-gray-50 max-h-72 overflow-y-auto">
                  {/* Property Files (from Dropbox) */}
                  {availableFiles!.propertyFiles.length > 0 && (
                    <div className="mb-3">
                      <p className="text-xs font-medium text-gray-500 uppercase mb-2">Property Files</p>
                      <div className="space-y-1">
                        {availableFiles!.propertyFiles.map((file) => (
                          <label key={file.name} className="flex items-center gap-2 cursor-pointer hover:bg-gray-100 p-1 rounded">
                            <input
                              type="checkbox"
                              checked={selectedPropertyFiles.has(file.name)}
                              onChange={() => togglePropertyFile(file.name)}
                              className="h-4 w-4 text-blue-600 focus:ring-blue-500 border-gray-300 rounded"
                            />
                            <span className="text-sm text-gray-700 truncate">{file.name}</span>
                          </label>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Property Unit Files (from Dropbox) */}
                  {availableFiles!.propertyUnitFiles.length > 0 && (
                    <div className="mb-3">
                      <p className="text-xs font-medium text-gray-500 uppercase mb-2">Unit Files</p>
                      <div className="space-y-1">
                        {availableFiles!.propertyUnitFiles.map((file) => (
                          <label key={file.name} className="flex items-center gap-2 cursor-pointer hover:bg-gray-100 p-1 rounded">
                            <input
                              type="checkbox"
                              checked={selectedPropertyUnitFiles.has(file.name)}
                              onChange={() => togglePropertyUnitFile(file.name)}
                              className="h-4 w-4 text-blue-600 focus:ring-blue-500 border-gray-300 rounded"
                            />
                            <span className="text-sm text-gray-700 truncate">{file.name}</span>
                          </label>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Site Submit + Deal Files (from Dropbox, linked on selection) */}
                  {([
                    ['Site Submit Files', availableFiles!.siteSubmitFiles, selectedSiteSubmitFiles, setSelectedSiteSubmitFiles],
                    ['Deal Files', availableFiles!.dealFiles, selectedDealFiles, setSelectedDealFiles],
                  ] as const).map(([title, files, selected, setSelected]) =>
                    files && files.length > 0 ? (
                      <div key={title} className="mb-3">
                        <p className="text-xs font-medium text-gray-500 uppercase mb-2">{title}</p>
                        <div className="space-y-1">
                          {files.map((file) => (
                            <label key={file.path} className="flex items-center gap-2 cursor-pointer hover:bg-gray-100 p-1 rounded">
                              <input
                                type="checkbox"
                                checked={selected.has(file.path!)}
                                disabled={linkingPaths.has(file.path!)}
                                onChange={() => toggleLinkedFile(file, selected, setSelected)}
                                className="h-4 w-4 text-blue-600 focus:ring-blue-500 border-gray-300 rounded"
                              />
                              <span className="text-sm text-gray-700 truncate" title={file.label || file.name}>{file.label || file.name}</span>
                              {linkingPaths.has(file.path!) && <span className="text-xs text-gray-400">linking…</span>}
                            </label>
                          ))}
                        </div>
                      </div>
                    ) : null
                  )}

                  {/* Static URLs from Property Record */}
                  {(availableFiles!.marketingMaterials || availableFiles!.sitePlan || availableFiles!.demographics) && (
                    <div>
                      <p className="text-xs font-medium text-gray-500 uppercase mb-2">Property Record Links</p>
                      <div className="space-y-1">
                        {availableFiles!.marketingMaterials && (
                          <label className="flex items-center gap-2 cursor-pointer hover:bg-gray-100 p-1 rounded">
                            <input
                              type="checkbox"
                              checked={includeMarketingMaterials}
                              onChange={() => setIncludeMarketingMaterials(!includeMarketingMaterials)}
                              className="h-4 w-4 text-blue-600 focus:ring-blue-500 border-gray-300 rounded"
                            />
                            <span className="text-sm text-gray-700">Marketing Materials</span>
                          </label>
                        )}
                        {availableFiles!.sitePlan && (
                          <label className="flex items-center gap-2 cursor-pointer hover:bg-gray-100 p-1 rounded">
                            <input
                              type="checkbox"
                              checked={includeSitePlan}
                              onChange={() => setIncludeSitePlan(!includeSitePlan)}
                              className="h-4 w-4 text-blue-600 focus:ring-blue-500 border-gray-300 rounded"
                            />
                            <span className="text-sm text-gray-700">Site Plan</span>
                          </label>
                        )}
                        {availableFiles!.demographics && (
                          <label className="flex items-center gap-2 cursor-pointer hover:bg-gray-100 p-1 rounded">
                            <input
                              type="checkbox"
                              checked={includeDemographics}
                              onChange={() => setIncludeDemographics(!includeDemographics)}
                              className="h-4 w-4 text-blue-600 focus:ring-blue-500 border-gray-300 rounded"
                            />
                            <span className="text-sm text-gray-700">Demographics Report</span>
                          </label>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Attachments */}
            <div className="mb-4">
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Attachments <span className="text-gray-400 font-normal">(optional - attach local files)</span>
              </label>
              <div className="flex items-center gap-2">
                <label className="cursor-pointer px-3 py-2 text-sm font-medium text-gray-700 bg-white border border-gray-300 rounded-md hover:bg-gray-50 focus-within:ring-2 focus-within:ring-blue-500">
                  <input
                    type="file"
                    multiple
                    onChange={handleFileSelect}
                    className="sr-only"
                  />
                  <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4 inline mr-1" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15.172 7l-6.586 6.586a2 2 0 102.828 2.828l6.414-6.586a4 4 0 00-5.656-5.656l-6.415 6.585a6 6 0 108.486 8.486L20.5 13" />
                  </svg>
                  Attach Files
                </label>
                <span className="text-xs text-gray-500">Max 40MB per email</span>
              </div>

              {/* Attached Files List */}
              {attachments.length > 0 && (
                <div className="mt-2 space-y-2">
                  {attachments.map((attachment, index) => (
                    <div
                      key={index}
                      className="flex items-center justify-between p-2 bg-gray-50 border border-gray-200 rounded-md"
                    >
                      <div className="flex items-center gap-2 flex-1 min-w-0">
                        <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4 text-gray-400 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                        </svg>
                        <span className="text-sm text-gray-700 truncate">{attachment.filename}</span>
                        <span className="text-xs text-gray-500 flex-shrink-0">
                          ({formatFileSize(Math.round(attachment.content.length * 0.75))})
                        </span>
                      </div>
                      <button
                        onClick={() => handleRemoveAttachment(index)}
                        className="ml-2 text-red-600 hover:text-red-800"
                        title="Remove attachment"
                      >
                        <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor">
                          <path fillRule="evenodd" d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z" clipRule="evenodd" />
                        </svg>
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Broker Commentary - styled prominently to encourage use */}
            <div className={`mb-4 p-3 rounded-lg border-2 ${customNote.trim() ? 'border-green-300 bg-green-50' : 'border-amber-300 bg-amber-50'}`}>
              <label className="flex items-center gap-2 text-sm font-medium mb-2">
                {customNote.trim() ? (
                  <svg className="w-5 h-5 text-green-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
                  </svg>
                ) : (
                  <svg className="w-5 h-5 text-amber-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                  </svg>
                )}
                <span className={customNote.trim() ? 'text-green-800' : 'text-amber-800'}>
                  Broker Commentary
                </span>
                <span className={`font-normal ${customNote.trim() ? 'text-green-600' : 'text-amber-600'}`}>
                  {customNote.trim() ? '(will appear after greeting)' : '(recommended - add your insights!)'}
                </span>
              </label>
              <textarea
                value={customNote}
                onChange={(e) => setCustomNote(e.target.value)}
                rows={3}
                className={`block w-full rounded-md shadow-sm text-sm ${
                  customNote.trim()
                    ? 'border-green-300 bg-white focus:border-green-500 focus:ring-green-500'
                    : 'border-amber-300 bg-white focus:border-amber-500 focus:ring-amber-500'
                }`}
                placeholder="Add your commentary about this property - what makes it special, key selling points, why this is a good fit for the client..."
              />
            </div>

            {/* Email Preview */}
            <div className="mb-2">
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Email Preview
              </label>
              <p className="text-xs text-gray-500 mb-2">
                This is exactly how the email will appear to recipients
              </p>
            </div>
            <div className="border border-gray-300 rounded-md p-4 bg-white min-h-[300px] max-h-[400px] overflow-y-auto">
              <div dangerouslySetInnerHTML={{ __html: getFinalHtmlBody() }} />
            </div>

            {/* Closing message - editable per email; clear it to leave it out.
                Only when the body is generated here (templateData); a fixed defaultBody can't take it. */}
            {templateData && (
            <div className="mt-4">
              <div className="flex items-center justify-between mb-1">
                <label className="block text-sm font-medium text-gray-700">
                  Closing Message <span className="text-gray-400 font-normal">(above "Thanks!" — clear to remove)</span>
                </label>
                <div className="flex gap-3 text-xs">
                  {closingMessage !== DEFAULT_SITE_SUBMIT_CLOSING && (
                    <button type="button" onClick={() => setClosingMessage(DEFAULT_SITE_SUBMIT_CLOSING)} className="text-blue-600 hover:text-blue-800">
                      Reset to default
                    </button>
                  )}
                  {closingMessage.trim() && (
                    <button type="button" onClick={() => setClosingMessage('')} className="text-red-600 hover:text-red-800">
                      Remove
                    </button>
                  )}
                </div>
              </div>
              <textarea
                value={closingMessage}
                onChange={(e) => setClosingMessage(e.target.value)}
                rows={2}
                className="block w-full rounded-md border-gray-300 shadow-sm focus:border-blue-500 focus:ring-blue-500 text-sm"
                placeholder="No closing message — the email ends with &quot;Thanks!&quot;"
              />
            </div>
            )}
          </div>

          {/* Footer */}
          <div className="bg-gray-50 px-6 py-4 flex justify-between items-center">
            <div className="text-sm text-gray-500">
              {toRecipients.length} recipient{toRecipients.length !== 1 ? 's' : ''}
              {ccRecipients.length > 0 && `, ${ccRecipients.length} CC`}
              {bccRecipients.length > 0 && `, ${bccRecipients.length} BCC`}
              {attachments.length > 0 && `, ${attachments.length} attachment${attachments.length !== 1 ? 's' : ''}`}
            </div>
            <div className="flex space-x-3">
              <button
                onClick={onClose}
                className="px-4 py-2 text-sm font-medium text-gray-700 bg-white border border-gray-300 rounded-md hover:bg-gray-50"
                disabled={sending}
              >
                Cancel
              </button>
              <button
                onClick={handleSend}
                disabled={sending || toRecipients.length === 0}
                className="px-4 py-2 text-sm font-medium text-white bg-blue-600 border border-transparent rounded-md hover:bg-blue-700 disabled:opacity-50 flex items-center gap-2"
              >
                {sending ? (
                  <>
                    <svg className="animate-spin h-4 w-4" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                    </svg>
                    Sending...
                  </>
                ) : (
                  <>
                    <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
                      <path d="M2.003 5.884L10 9.882l7.997-3.998A2 2 0 0016 4H4a2 2 0 00-1.997 1.884z" />
                      <path d="M18 8.118l-8 4-8-4V14a2 2 0 002 2h12a2 2 0 002-2V8.118z" />
                    </svg>
                    Send
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

// Recipient Field Component
interface RecipientFieldProps {
  label: string;
  recipients: string[];
  onAdd: (email: string) => void;
  onRemove: (email: string) => void;
}

const RecipientField: React.FC<RecipientFieldProps> = ({ label, recipients, onAdd, onRemove }) => {
  const [inputValue, setInputValue] = useState('');

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' || e.key === ',' || e.key === ' ') {
      e.preventDefault();
      if (inputValue.trim()) {
        onAdd(inputValue);
        setInputValue('');
      }
    }
  };

  return (
    <div className="mb-4">
      <label className="block text-sm font-medium text-gray-700 mb-1">
        {label}
      </label>
      <div className="flex flex-wrap gap-2 p-2 border border-gray-300 rounded-md min-h-[42px] focus-within:ring-2 focus-within:ring-blue-500 focus-within:border-blue-500">
        {recipients.map((email) => (
          <span
            key={email}
            className="inline-flex items-center gap-1 px-2 py-1 bg-blue-100 text-blue-800 rounded-md text-sm"
          >
            {email}
            <button
              onClick={() => onRemove(email)}
              className="text-blue-600 hover:text-blue-800 ml-1"
            >
              ×
            </button>
          </span>
        ))}
        <input
          type="text"
          value={inputValue}
          onChange={(e) => setInputValue(e.target.value)}
          onKeyDown={handleKeyDown}
          onBlur={() => {
            if (inputValue.trim()) {
              onAdd(inputValue);
              setInputValue('');
            }
          }}
          className="flex-1 min-w-[200px] border-none outline-none text-sm"
          placeholder={recipients.length === 0 ? `Enter ${label.toLowerCase()} email addresses...` : ''}
        />
      </div>
      <p className="mt-1 text-xs text-gray-500">Press Enter, comma, or space to add multiple emails</p>
    </div>
  );
};

export default EmailComposerModal;
