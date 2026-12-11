// Stub for the Certificates tag: getCertificates, createCertificate, getCertificateByID,
// revokeCertificateByID, restoreCertificateByID. Role/scope enforcement (Admin-only for
// create/revoke, SuperAdmin-only for restore per docs/portal/openapi.yml) is a frontend concern
// here (gate the buttons on the signed-in user's role) — this stub only models the data.
import { certificates } from './mockData';
import { conflict, genId, notFound, nowIso, stubCall } from './stubClient';
import type { Certificate, CertificateCreateResponse } from './types';

const MAX_ACTIVE_CERTIFICATES = 5;
const CERT_VALIDITY_DAYS = 90;

export const getCertificates = (orgId: string, signal?: AbortSignal): Promise<Certificate[]> =>
  stubCall(() => certificates.filter((c) => c.OrganisationID === orgId), signal);

export const getCertificateByID = (orgId: string, certId: string, signal?: AbortSignal): Promise<Certificate> =>
  stubCall(
    () =>
      certificates.find((c) => c.OrganisationID === orgId && c.CertificateID === certId) ??
      notFound('Certificate', certId),
    signal
  );

export const createCertificate = (
  orgId: string,
  generatedByUserId: string,
  signal?: AbortSignal
): Promise<CertificateCreateResponse> =>
  stubCall(() => {
    const activeCount = certificates.filter((c) => c.OrganisationID === orgId && c.Status === 'ACTIVE').length;
    if (activeCount >= MAX_ACTIVE_CERTIFICATES) {
      conflict(`${orgId} already has ${MAX_ACTIVE_CERTIFICATES} active certificates — revoke one first`);
    }
    const validFrom = new Date();
    const expiresAt = new Date(validFrom.getTime() + CERT_VALIDITY_DAYS * 24 * 60 * 60 * 1000);
    const isoDate = (d: Date) => d.toISOString().slice(0, 10);
    const certificateId = `${orgId.toLowerCase()}.${isoDate(validFrom)}.${isoDate(expiresAt)}`;
    const created: Certificate = {
      CertificateID: certificateId,
      OrganisationID: orgId,
      ValidFrom: validFrom.toISOString(),
      ExpiresAt: expiresAt.toISOString(),
      Status: 'ACTIVE',
      GeneratedBy: generatedByUserId,
    };
    certificates.push(created);
    return { ...created, DownloadUrl: `blob:stub-download/${genId()}` };
  }, signal);

export const revokeCertificateByID = (
  orgId: string,
  certId: string,
  reason?: string,
  signal?: AbortSignal
): Promise<Certificate> =>
  stubCall(() => {
    const existing =
      certificates.find((c) => c.OrganisationID === orgId && c.CertificateID === certId) ??
      notFound('Certificate', certId);
    existing.Status = 'REVOKED';
    existing.RevokedAt = nowIso();
    existing.RevokedReason = reason;
    return existing;
  }, signal);

export const restoreCertificateByID = (orgId: string, certId: string, signal?: AbortSignal): Promise<Certificate> =>
  stubCall(() => {
    const existing =
      certificates.find((c) => c.OrganisationID === orgId && c.CertificateID === certId) ??
      notFound('Certificate', certId);
    existing.Status = 'ACTIVE';
    existing.RevokedAt = undefined;
    existing.RevokedReason = undefined;
    return existing;
  }, signal);
