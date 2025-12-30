// routes/me.js
import express from "express";
import Organization from "../models/Organization.js";
import Membership from "../models/Membership.js";
import { Octokit } from 'octokit';
import { getInstallationToken } from "../member.js";

const router = express.Router();
async function isMemberByGithubApp({
    installationId,
    orgLogin,
    githubUsername
}) {
    const token = await getInstallationToken(installationId);
    const octokit = new Octokit({ auth: token });

    try {
        const members = await octokit.paginate(
            "GET /orgs/{org}/members",
            {
                org: orgLogin,
                per_page: 100
            }
        );
        console.log(members);


        const res = await octokit.request(
            "GET /orgs/{org}/members/{username}",
            {
                org: orgLogin,
                username: githubUsername
            }
        );
        console.log("Membership check response:", res);
        return true;
    } catch (e) {
        if (e.status === 404) return false;
        throw e;
    }
}

router.get("/me/orgs", async (req, res) => {
    // mocked user for testing
    const user = {
        _id: "64b8f0f2f1c2a3b4c5d6e7f8",
        githubId: 117728483, // MUST be real GitHub user ID
        username: "Abhi9868",
    };

    const orgs = await Organization.find({ provider: "github" });
    const response = [];

    for (const org of orgs) {
        console.log("Checking org:", org.slug);
        let membership = await Membership.findOne({
            userId: user._id,
            orgId: org._id
        });
        console.log("Existing membership:", membership);

        // 🔹 If not in DB, check GitHub ONCE
        if (!membership && org.type === "github") {
            console.log("Verifying membership via GitHub API...");
            const isMember = await isMemberByGithubApp({
                installationId: org.installationId,
                orgLogin: org.slug,
                githubUsername: user.username
            });
            console.log("Is member according to GitHub:", isMember);

            if (isMember) {
                membership = await Membership.create({
                    userId: user._id,
                    orgId: org._id,
                    role: "member",
                    verifiedAt: new Date()
                });
            }
        }

        // ❌ NOT A MEMBER → SKIP ORG
        if (!membership) continue;

        // ✅ MEMBER → RETURN ORG
        response.push({
            id: org._id,
            name: org.name,
            type: org.type, // personal | github
            joined: true,
            role: membership.role
        });
    }

    res.json({
        success: true,
        data: response
    });
});


export default router;
