import express from 'express';
import fs from 'fs';
import jwt from 'jsonwebtoken'; // kept in case you want it; not required for octokit flows below
import mongoose from 'mongoose';
import bodyParser from 'body-parser';
import User from './models/User.js';
import Installation from './models/Installation.js';
import dotenv from 'dotenv';
import crypto from 'crypto';

import { Octokit } from 'octokit';
import { createAppAuth } from '@octokit/auth-app';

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

async function mockReviewPR({ owner, repo, pull_number }) {
    // Mock logic (later replace with AI scan)
    const issuesFound = Math.random() < 0.5;

    if (issuesFound) {
        return {
            event: "REQUEST_CHANGES",
            body: `🚨 **Precogs AI Review**

Potential issues detected:
- Hardcoded secret (example)
- Possible SQL injection risk

❌ Not safe to merge.
`
        };
    }

    return {
        event: "APPROVE",
        body: `✅ **Precogs AI Review**

No critical issues found.
Safe to merge. 🎉
`
    };
}

import { scanWithGemini } from "./services/geminiService.js";
async function fetchPRFiles(octokit, owner, repo, pull_number) {
    const files = [];
    let page = 1;

    while (true) {
        const res = await octokit.request(
            "GET /repos/{owner}/{repo}/pulls/{pull_number}/files",
            {
                owner,
                repo,
                pull_number,
                per_page: 100,
                page
            }
        );

        files.push(...res.data);
        if (res.data.length < 100) break;
        page++;
    }

    return files;
}

async function fetchFileContent(octokit, owner, repo, path, ref) {
    const res = await octokit.request(
        "GET /repos/{owner}/{repo}/contents/{path}",
        { owner, repo, path, ref }
    );

    return Buffer.from(res.data.content, "base64").toString("utf8");
}

async function reviewPRWithGemini({
    octokit,
    owner,
    repo,
    pull_number,
    sha
}) {
    const repoUrl = `https://github.com/${owner}/${repo}`;
    const files = await fetchPRFiles(octokit, owner, repo, pull_number);

    const allVulns = [];

    for (const file of files) {
        // Skip non-code files
        if (!file.filename || !file.patch) continue;
        if (file.filename.endsWith(".md")) continue;

        const code = await fetchFileContent(
            octokit,
            owner,
            repo,
            file.filename,
            sha
        );

        const result = await scanWithGemini(
            code,
            repoUrl,
            file.filename
        );

        if (result?.vulnerabilities?.length) {
            allVulns.push(...result.vulnerabilities);
        }
    }

    return allVulns;
}
async function postReviewInProgress({
    octokit,
    owner,
    repo,
    pull_number
}) {
    await octokit.request(
        "POST /repos/{owner}/{repo}/pulls/{pull_number}/reviews",
        {
            owner,
            repo,
            pull_number,
            event: "COMMENT",
            body: `⏳ **Precogs AI Security Review in Progress**

Our automated security analysis is running.
This may take a few moments depending on PR size.

You’ll receive the final verdict shortly.`
        }
    );
}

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
                    const inst = {
                        installationId: installation.id,
                        accountId: installation.account.id,
                        accountLogin: installation.account.login,
                        accountType: installation.account.type,
                        repos: installation.repositories?.map(r => ({
                            id: r.id,
                            name: r.name,
                            full_name: r.full_name,
                            private: r.private
                        })) || []
                    };

                    await Installation.updateOne(
                        { installationId: installation.id },
                        inst,
                        { upsert: true }
                    );

                    console.log('Saved installation:', installation.id);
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

            //--------------------------
            // PULL REQUEST EVENT
            //--------------------------
            if (event === "pull_request") {
                const action = body.action;
                console.log("🔔 PULL REQUEST EVENT", action);

                // Only review on these actions
                const validActions = ["opened", "synchronize", "reopened"];

                if (!validActions.includes(action)) {
                    return res.status(200).send("Ignored PR action");
                }

                const installationId = body.installation?.id;
                if (!installationId) {
                    console.error("Missing installation ID");
                    return res.status(400).send("No installation ID");
                }

                const owner = body.repository.owner.login;
                const repo = body.repository.name;
                const pull_number = body.pull_request.number;

                console.log(
                    `🔍 PR detected: ${owner}/${repo} #${pull_number}`
                );

                // 1️⃣ Get installation token
                const token = await getInstallationToken(installationId);
                const octokit = new Octokit({ auth: token });

                // 2️⃣ Run mock review
                // const review = await mockReviewPR({
                //     owner,
                //     repo,
                //     pull_number
                // });
                const sha = body.pull_request.head.sha;
                // 🔔 Immediately notify user
                await postReviewInProgress({
                    octokit,
                    owner,
                    repo,
                    pull_number
                });

                const vulnerabilities = await reviewPRWithGemini({
                    octokit,
                    owner,
                    repo,
                    pull_number,
                    sha
                });
                console.log("Vulnerabilities found:", vulnerabilities);

                const hasBlockingIssues = vulnerabilities.some(v =>
                    ["CRITICAL", "HIGH"].includes(v.severity)
                );

                const review = hasBlockingIssues
                    ? {
                        event: "REQUEST_CHANGES",
                        body: `🚨 **Precogs AI Security Review**

${vulnerabilities.length} security issue(s) detected.

${vulnerabilities
                                .map(
                                    v =>
                                        `• **${v.severity}** – ${v.title} (${v.file}:${v.line})`
                                )
                                .join("\n")}

❌ Not safe to merge.
`
                    }
                    : {
                        event: "APPROVE",
                        body: `✅ **Precogs AI Security Review**

No critical or high-risk vulnerabilities detected.

Safe to merge. 🎉
`
                    };


                // 3️⃣ Post PR review as Precogs AI[bot]
                await octokit.request(
                    "POST /repos/{owner}/{repo}/pulls/{pull_number}/reviews",
                    {
                        owner,
                        repo,
                        pull_number,
                        event: review.event, // APPROVE / REQUEST_CHANGES / COMMENT
                        body: review.body
                    }
                );

                console.log(
                    `✅ Review posted by Precogs AI on PR #${pull_number}`
                );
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


async function getInstallationToken(installationId) {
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
