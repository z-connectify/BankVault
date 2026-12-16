export interface DriveFileMetadata {
  id: string;
  name: string;
  mimeType?: string;
  modifiedTime?: string;
  md5Checksum?: string;
  headRevisionId?: string;
  trashed?: boolean;
}

export class DriveApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'DriveApiError';
    this.status = status;
  }
}

export class DriveConflictError extends Error {
  remoteMetadata: DriveFileMetadata;
  constructor(message: string, remoteMetadata: DriveFileMetadata) {
    super(message);
    this.name = 'DriveConflictError';
    this.remoteMetadata = remoteMetadata;
  }
}

export interface DriveApiClient {
  findOrCreateBankFolder(folderName?: string): Promise<string>;
  listFolderFiles(folderId: string): Promise<DriveFileMetadata[]>;
  getFileMetadata(fileId: string): Promise<DriveFileMetadata>;
  downloadJsonFile<T = unknown>(fileId: string): Promise<T>;
  createJsonFile(
    folderId: string,
    fileName: string,
    content: unknown
  ): Promise<DriveFileMetadata>;
  updateJsonFile(
    fileId: string,
    content: unknown,
    expectedModifiedTime?: string | null
  ): Promise<DriveFileMetadata>;
  deleteFile(fileId: string): Promise<void>;
}

const DRIVE_FILES_URL = 'https://www.googleapis.com/drive/v3/files';
const DRIVE_UPLOAD_URL = 'https://www.googleapis.com/upload/drive/v3/files';
const DRIVE_ID_PATTERN = /^[A-Za-z0-9._-]{3,256}$/;
const DRIVE_REQUEST_TIMEOUT_MS = 30_000;

function assertValidDriveId(id: string, label: string): string {
  const trimmed = id.trim();
  if (!DRIVE_ID_PATTERN.test(trimmed)) {
    throw new DriveApiError(`Invalid Google Drive ${label} identifier.`, 400);
  }
  return trimmed;
}

export class RealGoogleDriveClient implements DriveApiClient {
  private getToken: () => string | null;
  private onUnauthorized?: () => void;

  constructor(getToken: () => string | null, onUnauthorized?: () => void) {
    this.getToken = getToken;
    this.onUnauthorized = onUnauthorized;
  }

  private async request(url: string, init: RequestInit = {}): Promise<Response> {
    const token = this.getToken();
    if (!token) {
      throw new DriveApiError('Google Drive is not authenticated', 401);
    }

    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${token}`);

    const controller =
      !init.signal && typeof AbortController !== 'undefined'
        ? new AbortController()
        : null;
    const timeoutId = controller
      ? setTimeout(() => controller.abort(), DRIVE_REQUEST_TIMEOUT_MS)
      : null;

    let response: Response;
    try {
      response = await fetch(url, {
        ...init,
        headers,
        signal: init.signal ?? controller?.signal,
      });
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        throw new DriveApiError('Google Drive request timed out. Please retry.', 408);
      }
      throw new DriveApiError('Network error while communicating with Google Drive.', 503);
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
    }

    if (response.status === 401) {
      this.onUnauthorized?.();
      throw new DriveApiError('Google Drive session expired. Please reconnect.', 401);
    }

    if (!response.ok) {
      let detail = `Google Drive API error (${response.status})`;
      try {
        const errBody = (await response.json()) as { error?: { message?: string } };
        if (errBody?.error?.message) {
          detail = errBody.error.message;
        }
      } catch {
        // ignore JSON parse failure on error body
      }
      throw new DriveApiError(detail, response.status);
    }

    return response;
  }

  async findOrCreateBankFolder(folderName = 'Bank'): Promise<string> {
    const cleanName = folderName.trim() || 'Bank';
    if (/[\r\n'\\]/.test(cleanName)) {
      throw new DriveApiError('Invalid Drive folder name.', 400);
    }
    const query = `name = '${cleanName}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`;
    const params = new URLSearchParams({
      q: query,
      fields: 'files(id, name, createdTime)',
      spaces: 'drive',
      orderBy: 'createdTime asc',
      pageSize: '10',
    });

    const listRes = await this.request(`${DRIVE_FILES_URL}?${params.toString()}`);
    const listData = (await listRes.json()) as { files?: DriveFileMetadata[] };

    if (listData.files && listData.files.length > 0 && listData.files[0]?.id) {
      return assertValidDriveId(listData.files[0].id, 'folder');
    }

    const createRes = await this.request(`${DRIVE_FILES_URL}?fields=id,name`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: cleanName,
        mimeType: 'application/vnd.google-apps.folder',
      }),
    });

    const created = (await createRes.json()) as DriveFileMetadata;
    if (!created.id) {
      throw new DriveApiError('Failed to create Bank folder in Google Drive', 500);
    }
    return assertValidDriveId(created.id, 'folder');
  }

  async listFolderFiles(folderId: string): Promise<DriveFileMetadata[]> {
    const safeFolderId = assertValidDriveId(folderId, 'folder');
    const files: DriveFileMetadata[] = [];
    let pageToken: string | undefined;

    do {
      const params = new URLSearchParams({
        q: `'${safeFolderId}' in parents and trashed = false`,
        fields: 'nextPageToken, files(id, name, mimeType, modifiedTime, md5Checksum, headRevisionId, trashed)',
        spaces: 'drive',
        pageSize: '100',
      });
      if (pageToken) {
        params.set('pageToken', pageToken);
      }
      const res = await this.request(`${DRIVE_FILES_URL}?${params.toString()}`);
      const data = (await res.json()) as {
        files?: DriveFileMetadata[];
        nextPageToken?: string;
      };
      if (data.files) {
        files.push(...data.files);
      }
      pageToken = data.nextPageToken;
    } while (pageToken);

    return files;
  }

  async getFileMetadata(fileId: string): Promise<DriveFileMetadata> {
    const safeFileId = assertValidDriveId(fileId, 'file');
    const params = new URLSearchParams({
      fields: 'id, name, mimeType, modifiedTime, md5Checksum, headRevisionId, trashed',
    });
    const res = await this.request(`${DRIVE_FILES_URL}/${encodeURIComponent(safeFileId)}?${params.toString()}`);
    const meta = (await res.json()) as DriveFileMetadata;
    if (!meta?.id) {
      throw new DriveApiError('Google Drive returned incomplete file metadata.', 502);
    }
    return meta;
  }

  async downloadJsonFile<T = unknown>(fileId: string): Promise<T> {
    const safeFileId = assertValidDriveId(fileId, 'file');
    const res = await this.request(
      `${DRIVE_FILES_URL}/${encodeURIComponent(safeFileId)}?alt=media`
    );
    return (await res.json()) as T;
  }

  async createJsonFile(
    folderId: string,
    fileName: string,
    content: unknown
  ): Promise<DriveFileMetadata> {
    const safeFolderId = assertValidDriveId(folderId, 'folder');
    const cleanFileName = fileName.trim();
    if (!cleanFileName || cleanFileName.includes('/') || cleanFileName.includes('\\')) {
      throw new DriveApiError('Invalid Drive file name.', 400);
    }

    const boundary = `vault_boundary_${Date.now()}_${Math.random().toString(36).slice(2)}`;
    const metadata = JSON.stringify({
      name: cleanFileName,
      parents: [safeFolderId],
      mimeType: 'application/json',
    });
    const bodyText = JSON.stringify(content, null, 2);

    const multipartBody = [
      `--${boundary}`,
      'Content-Type: application/json; charset=UTF-8',
      '',
      metadata,
      `--${boundary}`,
      'Content-Type: application/json; charset=UTF-8',
      '',
      bodyText,
      `--${boundary}--`,
      '',
    ].join('\r\n');

    const params = new URLSearchParams({
      uploadType: 'multipart',
      fields: 'id, name, mimeType, modifiedTime, md5Checksum, headRevisionId',
    });

    const res = await this.request(`${DRIVE_UPLOAD_URL}?${params.toString()}`, {
      method: 'POST',
      headers: {
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body: multipartBody,
    });

    const created = (await res.json()) as DriveFileMetadata;
    if (!created?.id) {
      throw new DriveApiError('Google Drive did not return created file metadata.', 502);
    }
    return created;
  }

  async updateJsonFile(
    fileId: string,
    content: unknown,
    expectedModifiedTime?: string | null
  ): Promise<DriveFileMetadata> {
    const safeFileId = assertValidDriveId(fileId, 'file');
    if (expectedModifiedTime) {
      const currentMeta = await this.getFileMetadata(safeFileId);
      if (currentMeta.trashed) {
        throw new DriveConflictError('Remote file was moved to trash', currentMeta);
      }
      if (
        currentMeta.modifiedTime &&
        currentMeta.modifiedTime !== expectedModifiedTime
      ) {
        throw new DriveConflictError(
          'Remote file has a newer modification timestamp on Google Drive',
          currentMeta
        );
      }
    }

    const params = new URLSearchParams({
      uploadType: 'media',
      fields: 'id, name, mimeType, modifiedTime, md5Checksum, headRevisionId',
    });

    const res = await this.request(
      `${DRIVE_UPLOAD_URL}/${encodeURIComponent(safeFileId)}?${params.toString()}`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json; charset=UTF-8',
        },
        body: JSON.stringify(content, null, 2),
      }
    );

    const updated = (await res.json()) as DriveFileMetadata;
    if (!updated?.id) {
      throw new DriveApiError('Google Drive did not return updated file metadata.', 502);
    }
    return updated;
  }

  async deleteFile(fileId: string): Promise<void> {
    const safeFileId = assertValidDriveId(fileId, 'file');
    try {
      await this.request(`${DRIVE_FILES_URL}/${encodeURIComponent(safeFileId)}`, {
        method: 'DELETE',
      });
    } catch (err) {
      if (err instanceof DriveApiError && err.status === 404) {
        return;
      }
      throw err;
    }
  }
}
