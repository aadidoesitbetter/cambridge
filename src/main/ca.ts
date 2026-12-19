import { hostname } from 'node:os';
import forge from 'node-forge';
import fs from 'fs';
import path from 'path';
import { protectKeyStorage } from './key-permissions';

export class CAManager {
  private caDir: string;
  private caCertPath: string;
  private caKeyPath: string;
  private storageProtected = false;
  private caCert: forge.pki.Certificate | null = null;
  private caKey: forge.pki.rsa.PrivateKey | null = null;

  constructor(storageDir: string) {
    this.caDir = path.join(storageDir, 'ca');
    this.caCertPath = path.join(this.caDir, 'rootCA.crt');
    this.caKeyPath = path.join(this.caDir, 'rootCA.key');
    if (!fs.existsSync(this.caDir)) {
      fs.mkdirSync(this.caDir, { recursive: true });
    }
  }

  public getRootCertPem(): string {
    if (!this.caCert) this.loadOrCreateCA();
    return forge.pki.certificateToPem(this.caCert!);
  }

  public getRootCertDer(): Buffer {
    if (!this.caCert) this.loadOrCreateCA();
    const asn1 = forge.pki.certificateToAsn1(this.caCert!);
    const der = forge.asn1.toDer(asn1).getBytes();
    return Buffer.from(der, 'binary');
  }

  public loadOrCreateCA(): { cert: forge.pki.Certificate; key: forge.pki.rsa.PrivateKey } {
    if (this.caCert && this.caKey) {
      return { cert: this.caCert, key: this.caKey };
    }

    if (!this.storageProtected) {
      protectKeyStorage(this.caDir);
      this.storageProtected = true;
    }
    if (fs.existsSync(this.caCertPath) !== fs.existsSync(this.caKeyPath)) {
      throw new Error('CA certificate/key pair is incomplete. Restore both files from backup; existing trust was preserved.');
    }
    if (fs.existsSync(this.caCertPath) && fs.existsSync(this.caKeyPath)) {
      try {
        const certPem = fs.readFileSync(this.caCertPath, 'utf8');
        const keyPem = fs.readFileSync(this.caKeyPath, 'utf8');
        const cert = forge.pki.certificateFromPem(certPem);
        const key = forge.pki.privateKeyFromPem(keyPem);
        const publicKey = cert.publicKey as forge.pki.rsa.PublicKey;
        if (!publicKey.n.equals(key.n) || !publicKey.e.equals(key.e) || !cert.verify(cert)
            || cert.validity.notAfter.getTime() <= Date.now() || cert.validity.notBefore.getTime() > Date.now()
            || !(cert.getExtension('basicConstraints') as { cA?: boolean })?.cA) {
          throw new Error('Invalid CA identity');
        }
        this.caCert = cert;
        this.caKey = key;
        return { cert: this.caCert, key: this.caKey };
      } catch (err) {
        throw new Error('Existing CA files are invalid or expired. Restore the matching certificate and key; Cambridge will not silently replace trusted identity.');
      }
    }

    console.log('[CA] Generating new CamBridge Local Root CA...');
    const keys = forge.pki.rsa.generateKeyPair(2048);
    const cert = forge.pki.createCertificate();
    cert.publicKey = keys.publicKey;
    cert.serialNumber = '01' + forge.util.bytesToHex(forge.random.getBytesSync(16));

    const now = new Date();
    cert.validity.notBefore = new Date(now.getTime() - 24 * 60 * 60 * 1000); // Backdate 1 day
    cert.validity.notAfter = new Date(now.getTime() + 10 * 365 * 24 * 60 * 60 * 1000); // 10 years

    const attrs = [
      { name: 'commonName', value: 'CamBridge Local Root CA' },
      { name: 'organizationName', value: 'CamBridge' },
      { name: 'organizationalUnitName', value: 'Local CA' },
      { name: 'countryName', value: 'US' }
    ];
    cert.setSubject(attrs);
    cert.setIssuer(attrs);

    cert.setExtensions([
      { name: 'basicConstraints', cA: true, critical: true },
      { name: 'keyUsage', keyCertSign: true, cRLSign: true, critical: true },
      { name: 'subjectKeyIdentifier' }
    ]);

    cert.sign(keys.privateKey, forge.md.sha256.create());


    const certPem = forge.pki.certificateToPem(cert);
    const keyPem = forge.pki.privateKeyToPem(keys.privateKey);

    fs.writeFileSync(this.caCertPath, certPem, { mode: 0o600 });
    fs.writeFileSync(this.caKeyPath, keyPem, { mode: 0o600 });
    // Also save rootCA.pem copy
    fs.writeFileSync(path.join(this.caDir, 'rootCA.pem'), certPem, { mode: 0o600 });

    protectKeyStorage(this.caDir);
    this.caCert = cert;
    this.caKey = keys.privateKey;
    console.log('[CA] Root CA created with protected key storage.');
    return { cert, key: keys.privateKey };
  }

  public generateLeafCert(ipAddresses: string[]): { certPem: string; keyPem: string } {
    const { cert: caCert, key: caKey } = this.loadOrCreateCA();

    console.log(`[CA] Minting leaf certificate for IPs: [${ipAddresses.join(', ')}]`);
    const leafKeys = forge.pki.rsa.generateKeyPair(2048);
    const leafCert = forge.pki.createCertificate();

    leafCert.publicKey = leafKeys.publicKey;
    leafCert.serialNumber = '02' + forge.util.bytesToHex(forge.random.getBytesSync(16));

    const now = new Date();
    leafCert.validity.notBefore = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    // iOS requires validity <= 825 days for server certificates
    leafCert.validity.notAfter = new Date(now.getTime() + 365 * 24 * 60 * 60 * 1000);

    const attrs = [
      { name: 'commonName', value: 'CamBridge Server' },
      { name: 'organizationName', value: 'CamBridge' }
    ];
    leafCert.setSubject(attrs);
    leafCert.setIssuer(caCert.subject.attributes);

    // Build SAN extension with all local IPs and localhost
    const altNames: any[] = [
      { type: 2, value: 'localhost' },
      { type: 2, value: hostname().toLowerCase() + '.local' },
      { type: 7, ip: '127.0.0.1' }
    ];

    for (const ip of ipAddresses) {
      if (ip && ip !== '127.0.0.1') {
        altNames.push({ type: 7, ip });
      }
    }

    leafCert.setExtensions([
      { name: 'basicConstraints', cA: false },
      { name: 'keyUsage', digitalSignature: true, keyEncipherment: true },
      { name: 'extKeyUsage', serverAuth: true },
      { name: 'subjectAltName', altNames },
      { name: 'authorityKeyIdentifier', keyIdentifier: (caCert as any).generateSubjectKeyIdentifier().getBytes() }
    ]);

    leafCert.sign(caKey, forge.md.sha256.create());

    const certPem = forge.pki.certificateToPem(leafCert);
    const keyPem = forge.pki.privateKeyToPem(leafKeys.privateKey);

    return { certPem, keyPem };
  }
}

