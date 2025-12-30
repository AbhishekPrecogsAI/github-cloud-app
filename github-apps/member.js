import express from 'express';
import fs from 'fs';
import jwt from 'jsonwebtoken'; // kept in case you want it; not required for octokit flows below
import mongoose from 'mongoose';
import bodyParser from 'body-parser';
import User from './models/User.js';
import Installation from './models/Installation.js';
import dotenv from 'dotenv';
import crypto from 'crypto';
import memberRoutes from './routes/me.js';
import { Octokit } from 'octokit';
import { createAppAuth } from '@octokit/auth-app';
import Organization from './models/Organization.js';

dotenv.config();

const {
    GITHUB_APP_ID,
    GITHUB_CLIENT_ID,
    GITHUB_CLIENT_SECRET,
    GITHUB_PRIVATE_KEY_PATH,
    MONGO_URI,
    WEBHOOK_SECRET,
} = process.env;

const privateKey = fs.readFileSync(GITHUB_PRIVATE_KEY_PATH, 'utf8');
const app = express();

// connect mongo
mongoose.connect(MONGO_URI, { useNewUrlParser: true, useUnifiedTopology: true });

// ---------- OAuth login (user identity) ----------
app.get('/auth/login', (req, res) => {
    // redirect user to GitHub OAuth authorisation
    const redirect = `https://github.com/login/oauth/authorize?client_id=${GITHUB_CLIENT_ID}&scope=read:user,user:email,repo`;
    res.redirect(redirect);
});

app.get('/auth/callback', async (req, res) => {
    try {
        const code = req.query.code;
        if (!code) return res.status(400).send('missing code');

        // Exchange code for access_token using octokit request
        // We create a plain Octokit (no auth) for this call
        // Exchange code for access_token using Octokit — call the HTML host endpoint
        const unauthOctokit = new Octokit();
        const tokenRes = await unauthOctokit.request('POST https://github.com/login/oauth/access_token', {
            client_id: GITHUB_CLIENT_ID,
            client_secret: GITHUB_CLIENT_SECRET,
            code,
            headers: {
                accept: 'application/json'
            }
        });
        console.log('OAuth token response:', tokenRes.data);

        const access_token = tokenRes.data && tokenRes.data.access_token;


        if (!access_token) return res.status(500).json({ error: 'no access token returned' });

        // fetch user info using token
        const userOctokit = new Octokit({ auth: access_token });
        const u = await userOctokit.request('GET /user');
        const emails = await userOctokit.request('GET /user/emails').catch(() => ({ data: [] })); // fallback

        const { id: githubId, login: username, avatar_url } = u.data;
        // Try to obtain primary email if possible
        const primaryEmailObj = Array.isArray(emails.data) ? emails.data.find(e => e.primary) : null;
        const email = primaryEmailObj ? primaryEmailObj.email : u.data.email || null;

        let user = await User.findOne({ githubId });
        if (!user) {
            user = await User.create({
                githubId,
                username,
                avatarUrl: avatar_url,
                email,
                accessToken: access_token,
            });
        } else {
            user.accessToken = access_token;
            await user.save();
        }

        // create session (cookie, JWT, etc). For demo: return JSON with token
        res.json({ message: 'logged in', user });
    } catch (err) {
        console.error('OAuth callback error', err);
        res.status(500).json({ error: 'oauth callback failed', details: err.message });
    }
});
// https://github.com/apps/precoggs-ai
// ---------- Install app link ----------
app.get('/install-link', (req, res) => {
    // Replace with your app slug if needed. Using same style as you had.
    const installUrl = `https://github.com/apps/precoggs-ai/installations/new`;
    res.json({ installUrl });
});

app.use('/api', memberRoutes);


app.post(
    '/webhooks',
    express.raw({ type: 'application/json', limit: '1mb' }), // req.body = Buffer

    // Parse raw -> JSON
    (req, res, next) => {
        try {
            req.webhookJson = req.body && req.body.length
                ? JSON.parse(req.body.toString('utf8'))
                : {};
        } catch (err) {
            console.warn('Webhook JSON parse failed', err);
            return res.status(400).send('Invalid JSON');
        }
        next();
    },

    async (req, res) => {
        const secret = WEBHOOK_SECRET;
        const sig256 = req.headers['x-hub-signature-256'];
        const sig = req.headers['x-hub-signature'];
        const event = req.headers['x-github-event'];       // <--- EVENT TYPE HERE
        const delivery = req.headers['x-github-delivery'];

        // ============================
        // SIGNATURE VERIFICATION
        // ============================
        if (!req.body || req.body.length === 0) {
            return res.status(400).send('Empty body');
        }

        if (secret) {
            const hmac = crypto.createHmac('sha256', secret);
            hmac.update(req.body);
            const computedSig256 = 'sha256=' + hmac.digest('hex');

            if (sig256) {
                const a = Buffer.from(computedSig256);
                const b = Buffer.from(sig256);
                if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
                    return res.status(401).send('Invalid signature 256');
                }
            } else if (sig) {
                const hmac1 = crypto.createHmac('sha1', secret);
                hmac1.update(req.body);
                const computedSig1 = 'sha1=' + hmac1.digest('hex');
                const a = Buffer.from(computedSig1);
                const b = Buffer.from(sig);
                if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
                    return res.status(401).send('Invalid signature sha1');
                }
            } else {
                return res.status(400).send('Missing signature header');
            }
        }

        const body = req.webhookJson;
        console.log(`Webhook received >> event=${event}, action=${body.action}`);

        // ============================
        // HANDLE EVENTS
        // ============================
        try {
            // --------------------------
            // INSTALLATION
            // --------------------------
            if (event === 'installation') {
                const action = body.action;
                const installation = body.installation;
                console.log("debug installation event:", installation);

                if (action === 'created') {
                    const inst = body.installation;
                    const account = inst.account;

                    await Organization.findOneAndUpdate(
                        {
                            provider: "github",
                            providerOrgId: String(account.id)
                        },
                        {
                            provider: "github",
                            type: account.type === "User" ? "personal" : "github",
                            name: account.login,
                            slug: account.login,
                            providerOrgId: String(account.id),
                            installationId: inst.id
                        },
                        { upsert: true, new: true }
                    );

                    console.log("✅ Organization created/updated:", account.login);
                }

                if (action === 'deleted') {
                    await Installation.deleteOne({ installationId: installation.id });
                    console.log('Deleted installation:', installation.id);
                }
            }

            // --------------------------
            // INSTALLATION REPOS
            // --------------------------
            if (event === 'installation_repositories') {
                console.log(
                    'installation_repositories action:',
                    body.action,
                    body.repositories_added,
                    body.repositories_removed
                );
            }

            // --------------------------
            // PUSH EVENT
            // --------------------------
            if (event === 'push') {
                console.log('🔥 PUSH EVENT RECEIVED');
                console.log('Action:', event);
                console.log('Body:', body);
                const {
                    ref,
                    before,
                    after,
                    repository,
                    pusher,
                    installation
                } = body;

                console.log('Repo:', repository.full_name);
                console.log('Branch:', ref.replace('refs/heads/', ''));
                console.log('Commit:', after);
                console.log('Installation ID:', installation?.id);

                // example: enqueue deploy job in DB
            }



        } catch (err) {
            console.error('Webhook handler error', err);
            return res.status(500).send('Handler error');
        }

        res.status(200).send('OK');
    }
);

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// ---------- get installation access token ----------
// using @octokit/auth-app createAppAuth helper


export const getInstallationToken = async function(installationId) {
    if (!process.env.GITHUB_APP_ID) {
        throw new Error('GITHUB_APP_ID env var is missing');
    }
    if (!privateKey) {
        throw new Error('GITHUB_PRIVATE_KEY_PATH is missing or file not readable');
    }

    try {
        // createAppAuth accepts "appId" in newer versions (some older docs show "id")
        const auth = createAppAuth({
            appId: Number(process.env.GITHUB_APP_ID),
            privateKey,
            // optional but helpful if you also use OAuth flows
            clientId: process.env.GITHUB_CLIENT_ID,
            clientSecret: process.env.GITHUB_CLIENT_SECRET,
        });

        const installationAuth = await auth({
            type: 'installation',
            installationId: Number(installationId),
        });

        if (!installationAuth || !installationAuth.token) {
            console.error('No installation token returned:', installationAuth);
            throw new Error('Failed to acquire installation token');
        }

        return installationAuth.token; // short-lived
    } catch (err) {
        console.error('getInstallationToken error', err);
        throw err;
    }
}


// ---------- List repos for installation ----------
app.get('/installation/:installationId/repos', async (req, res) => {
    try {
        const { installationId } = req.params;
        const token = await getInstallationToken(installationId);

        // use octokit with installation token
        const instOctokit = new Octokit({ auth: token });
        const reposRes = await instOctokit.request('GET /installation/repositories');
        res.json(reposRes.data);
    } catch (err) {
        console.error('installation repos error', err);
        res.status(500).json({ error: 'failed to list repos', details: err.message });
    }
});



app.listen(3000, () => console.log('listening on 3000'));
