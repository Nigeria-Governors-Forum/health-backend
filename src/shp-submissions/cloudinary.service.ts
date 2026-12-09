import {
  Injectable,
  InternalServerErrorException,
  BadGatewayException,
} from '@nestjs/common';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';

export interface CloudinaryUploadResult {
  url: string;
  publicId: string;
  resourceType: string;
  bytes: number;
}

@Injectable()
export class CloudinaryService {
  private readEnvFallback(): Record<string, string> {
    const out: Record<string, string> = {};
    try {
      const envPath = path.resolve(process.cwd(), '.env');
      if (!fs.existsSync(envPath)) return out;
      const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        const eqIdx = trimmed.indexOf('=');
        if (eqIdx === -1) continue;
        const k = trimmed.slice(0, eqIdx).trim();
        let val = trimmed.slice(eqIdx + 1).trim();
        if (
          (val.startsWith('"') && val.endsWith('"')) ||
          (val.startsWith("'") && val.endsWith("'"))
        ) {
          val = val.slice(1, -1);
        }
        out[k] = val;
      }
    } catch {
      // Ignore fallback file read errors
    }
    return out;
  }

  private resolveCredentials(): {
    cloudName: string;
    apiKey: string;
    apiSecret: string;
  } {
    const fallback =
      !process.env.CLOUDINARY_CLOUD_NAME ||
      !process.env.CLOUDINARY_API_KEY ||
      !process.env.CLOUDINARY_API_SECRET
        ? this.readEnvFallback()
        : {};

    let cloudName =
      process.env.CLOUDINARY_CLOUD_NAME || fallback.CLOUDINARY_CLOUD_NAME || '';
    let apiKey =
      process.env.CLOUDINARY_API_KEY || fallback.CLOUDINARY_API_KEY || '';
    let apiSecret =
      process.env.CLOUDINARY_API_SECRET || fallback.CLOUDINARY_API_SECRET || '';

    const cloudinaryUrl =
      process.env.CLOUDINARY_URL || fallback.CLOUDINARY_URL || '';
    if ((!cloudName || !apiKey || !apiSecret) && cloudinaryUrl) {
      const match = cloudinaryUrl.match(
        /^cloudinary:\/\/([^:]+):([^@]+)@([^/?#]+)/i,
      );
      if (match) {
        apiKey = apiKey || decodeURIComponent(match[1]);
        apiSecret = apiSecret || decodeURIComponent(match[2]);
        cloudName = cloudName || decodeURIComponent(match[3]);
      }
    }

    if (!cloudName || !apiKey || !apiSecret) {
      throw new InternalServerErrorException(
        'Cloudinary credentials are not configured on the server.',
      );
    }

    return { cloudName, apiKey, apiSecret };
  }

  async uploadFile(params: {
    buffer: Buffer;
    originalName: string;
    mimeType?: string;
    state: string;
    year: number;
    segment?: string;
  }): Promise<CloudinaryUploadResult> {
    const { cloudName, apiKey, apiSecret } = this.resolveCredentials();
    const timestamp = Math.floor(Date.now() / 1000);
    const folder = 'health';
    void params.state;
    void params.year;
    void params.segment;

    const signaturePayload = `folder=${folder}&timestamp=${timestamp}${apiSecret}`;
    const signature = crypto
      .createHash('sha1')
      .update(signaturePayload)
      .digest('hex');

    const form = new FormData();
    const blob = new Blob([new Uint8Array(params.buffer)], {
      type: params.mimeType || 'application/octet-stream',
    });
    form.append('file', blob, params.originalName);
    form.append('api_key', apiKey);
    form.append('timestamp', String(timestamp));
    form.append('folder', folder);
    form.append('signature', signature);

    const response = await fetch(
      `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/auto/upload`,
      {
        method: 'POST',
        body: form,
      },
    );

    const data = (await response.json().catch(() => null)) as any;
    if (!response.ok || !data?.secure_url) {
      const reason = data?.error?.message || `HTTP ${response.status}`;
      throw new BadGatewayException(`Cloudinary upload failed: ${reason}`);
    }

    return {
      url: String(data.secure_url),
      publicId: String(data.public_id || ''),
      resourceType: String(data.resource_type || 'auto'),
      bytes: Number(data.bytes || params.buffer.length),
    };
  }

  private parseCloudinaryUrl(
    rawUrl: string,
    expectedCloudName: string,
  ): {
    resourceType: 'image' | 'raw' | 'video';
    deliveryType: string;
    publicId: string;
    format?: string;
    fileName: string;
  } | null {
    const match = rawUrl
      .trim()
      .match(
        /^https?:\/\/res\.cloudinary\.com\/([^/]+)\/(image|raw|video)\/(upload|authenticated|private)\/(?:v\d+\/)?(.+?)(?:\?.*)?$/i,
      );
    if (!match) return null;
    const [, urlCloud, resourceTypeRaw, deliveryType, tail] = match;
    if (urlCloud.toLowerCase() !== expectedCloudName.toLowerCase()) {
      return null;
    }
    const resourceType = resourceTypeRaw.toLowerCase() as
      | 'image'
      | 'raw'
      | 'video';
    const fileName = decodeURIComponent(tail.split('/').pop() || 'document');
    if (resourceType === 'raw') {
      return {
        resourceType,
        deliveryType: deliveryType.toLowerCase(),
        publicId: decodeURIComponent(tail),
        fileName,
      };
    }
    const dotIdx = tail.lastIndexOf('.');
    const hasExt = dotIdx > tail.lastIndexOf('/');
    const publicId = decodeURIComponent(hasExt ? tail.slice(0, dotIdx) : tail);
    const format = hasExt ? tail.slice(dotIdx + 1).toLowerCase() : undefined;
    return {
      resourceType,
      deliveryType: deliveryType.toLowerCase(),
      publicId,
      format,
      fileName,
    };
  }

  private inferMimeType(
    headerType: string | null,
    explicitMime?: string | null,
    formatOrName?: string | null,
  ): string {
    const cleanHeader = headerType?.split(';')[0]?.trim().toLowerCase();
    if (cleanHeader && cleanHeader !== 'application/octet-stream') {
      return cleanHeader;
    }
    if (explicitMime) return explicitMime;
    const lower = (formatOrName || '').toLowerCase();
    if (lower.endsWith('pdf')) return 'application/pdf';
    if (lower.endsWith('png')) return 'image/png';
    if (lower.endsWith('jpg') || lower.endsWith('jpeg')) return 'image/jpeg';
    if (lower.endsWith('webp')) return 'image/webp';
    if (lower.endsWith('gif')) return 'image/gif';
    return 'application/octet-stream';
  }

  async fetchDocumentBuffer(params: {
    url?: string | null;
    publicId?: string | null;
    resourceType?: string | null;
    mimeType?: string | null;
    fileName?: string | null;
  }): Promise<{ buffer: Buffer; contentType: string; fileName: string }> {
    const { cloudName, apiKey, apiSecret } = this.resolveCredentials();

    let parsed =
      params.url ? this.parseCloudinaryUrl(params.url, cloudName) : null;

    if (!parsed && params.publicId) {
      const rt = (
        params.resourceType === 'raw' || params.resourceType === 'video'
          ? params.resourceType
          : 'image'
      ) as 'image' | 'raw' | 'video';
      const fName = params.fileName || params.publicId.split('/').pop() || 'document';
      const dotIdx = fName.lastIndexOf('.');
      const format =
        rt !== 'raw' && dotIdx !== -1
          ? fName.slice(dotIdx + 1).toLowerCase()
          : undefined;
      parsed = {
        resourceType: rt,
        deliveryType: 'upload',
        publicId: params.publicId,
        format,
        fileName: fName,
      };
    }

    if (!parsed) {
      throw new BadGatewayException('Valid Cloudinary document reference not found.');
    }

    const timestamp = Math.floor(Date.now() / 1000);
    const sigEntries: Array<[string, string]> = [];
    if (parsed.format) sigEntries.push(['format', parsed.format]);
    sigEntries.push(['public_id', parsed.publicId]);
    sigEntries.push(['timestamp', String(timestamp)]);
    sigEntries.push(['type', parsed.deliveryType]);

    const sigPayload =
      sigEntries.map(([k, v]) => `${k}=${v}`).join('&') + apiSecret;
    const signature = crypto
      .createHash('sha1')
      .update(sigPayload)
      .digest('hex');

    const query = new URLSearchParams({
      api_key: apiKey,
      ...(parsed.format ? { format: parsed.format } : {}),
      public_id: parsed.publicId,
      timestamp: String(timestamp),
      type: parsed.deliveryType,
      signature,
    });

    const downloadEndpoint = `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/${parsed.resourceType}/download?${query.toString()}`;
    const response = await fetch(downloadEndpoint);
    if (!response.ok) {
      const errBody = await response.text().catch(() => '');
      throw new BadGatewayException(
        `Unable to retrieve document from Cloudinary (HTTP ${response.status})${errBody ? `: ${errBody.slice(0, 180)}` : ''}`,
      );
    }

    const arr = await response.arrayBuffer();
    const fileName = params.fileName || parsed.fileName;
    const contentType = this.inferMimeType(
      response.headers.get('content-type'),
      params.mimeType,
      parsed.format || fileName,
    );

    return {
      buffer: Buffer.from(arr),
      contentType,
      fileName,
    };
  }
}
