import { useState } from "react";
import { useTranslation } from "react-i18next";

import DashboardLayout from "../components/DashboardLayout";

import {
  auth,
  db,
} from "../firebase";

import {
  doc,
  getDoc,
  collection,
  query,
  where,
  getDocs,
  addDoc,
  serverTimestamp,
} from "firebase/firestore";

function PostOpportunity() {
  const { t } = useTranslation();
  const [title, setTitle] =
    useState("");

  const [company, setCompany] =
    useState("");

  const [location, setLocation] =
    useState("");

  const [type, setType] =
    useState("Full Time");

  const [salary, setSalary] =
    useState("");

  const [description, setDescription] =
    useState("");

  const [requirements, setRequirements] =
    useState("");

  const [deadline, setDeadline] =
    useState("");

  const [loading, setLoading] =
    useState(false);

  async function submitOpportunity() {
    try {
      setLoading(true);

      const user =
        auth.currentUser;

      if (!user) {
        alert(
          t("postOpportunity.loginRequired", { defaultValue: "Please login." })
        );
        return;
      }

      const userRef =
        doc(
          db,
          "users",
          user.uid
        );

      const userSnap =
        await getDoc(
          userRef
        );

      if (
        !userSnap.exists()
      ) {
        alert(
          t("postOpportunity.recruiterNotFound", { defaultValue: "Recruiter account not found." })
        );
        return;
      }

      const recruiter =
        userSnap.data()
          .recruiter;

      if (
        !recruiter
      ) {
        alert(
          t("postOpportunity.subscriptionRequired", { defaultValue: "Recruiter subscription required." })
        );
        return;
      }

      if (
        recruiter.status !==
        "active"
      ) {
        alert(
          t("postOpportunity.subscriptionInactive", { defaultValue: "Subscription inactive." })
        );
        return;
      }

      const expiry =
        recruiter.expiresAt?.toDate();

      if (
        expiry &&
        expiry <
          new Date()
      ) {
        alert(
          t("postOpportunity.subscriptionExpired", { defaultValue: "Subscription expired." })
        );
        return;
      }

      const jobsQuery =
        query(
          collection(
            db,
            "opportunities"
          ),
          where(
            "recruiterId",
            "==",
            user.uid
          ),
          where(
            "status",
            "==",
            "active"
          )
        );

      const jobs =
        await getDocs(
          jobsQuery
        );

      let maxJobs =
        Infinity;

      if (
        recruiter.plan ===
        "starter"
      ) {
        maxJobs = 5;
      }

      if (
        recruiter.plan ===
        "business"
      ) {
        maxJobs = 15;
      }

      if (
        jobs.size >=
        maxJobs
      ) {
        alert(
          t("postOpportunity.limitReached", { plan: recruiter.plan, defaultValue: `Your ${recruiter.plan} plan has reached its posting limit.` })
        );
        return;
        }
      await addDoc(
        collection(
          db,
          "opportunities"
        ),
        {
          recruiterId:
            user.uid,

          recruiterPlan:
            recruiter.plan,

          recruiterName:
            user.displayName ||
            company,

          title,

          company,

          location,

          employmentType:
            type,

          salary,

          description,

          requirements,

          deadline,

          status:
            "active",

          applications:
            0,

          featured:
            recruiter.plan !==
            "starter",

          analyticsEnabled:
            recruiter.plan !==
            "starter",

          createdAt:
            serverTimestamp(),

          updatedAt:
            serverTimestamp(),
        }
      );

      // Active opportunity limits are counted from the opportunity records above.
      // Do not write a client-controlled recruiter counter into the private user profile.

      alert(
        t("postOpportunity.success", { defaultValue: "Opportunity posted successfully." })
      );

      setTitle("");
      setCompany("");
      setLocation("");
      setSalary("");
      setDescription("");
      setRequirements("");
      setDeadline("");
    } catch (error) {
      console.error(error);

      alert(
        t("postOpportunity.failure", { defaultValue: "Unable to post opportunity." })
      );
    } finally {
      setLoading(false);
    }
  }

  const inputStyle = {
    width: "100%",
    padding: "14px",
    marginBottom: "16px",
    borderRadius: "12px",
    border:
      "1px solid #334155",
    background:
      "#1e293b",
    color: "white",
  };

  return (
    <DashboardLayout>
      <div
        style={{
          maxWidth: "850px",
          margin: "0 auto",
          color: "white",
        }}
      >
        <h1>{t("postOpportunity.heading", { defaultValue: "Post Opportunity" })}</h1>

        <p
          style={{
            color: "#94a3b8",
            marginBottom:
              "25px",
          }}
        >
          {t("postOpportunity.intro", { defaultValue: "Create a new opportunity for qualified applicants." })}
        </p>

        <input
          placeholder={t("postOpportunity.titleLabel", { defaultValue: "Opportunity Title" })}
          value={title}
          onChange={(e) =>
            setTitle(
              e.target.value
            )
          }
          style={inputStyle}
        />

        <input
          placeholder={t("postOpportunity.companyLabel", { defaultValue: "Company / Organization" })}
          value={company}
          onChange={(e) =>
            setCompany(
              e.target.value
            )
          }
          style={inputStyle}
        />

        <input
          placeholder={t("postOpportunity.locationLabel", { defaultValue: "Location" })}
          value={location}
          onChange={(e) =>
            setLocation(
              e.target.value
            )
          }
          style={inputStyle}
        />

        <select
          value={type}
          onChange={(e) =>
            setType(
              e.target.value
            )
          }
          style={inputStyle}
        >
          <option value="Full Time">{t("postOpportunity.fullTime", { defaultValue: "Full Time" })}</option>

          <option value="Part Time">{t("postOpportunity.partTime", { defaultValue: "Part Time" })}</option>

          <option value="Contract">{t("postOpportunity.contract", { defaultValue: "Contract" })}</option>

          <option value="Internship">{t("postOpportunity.internship", { defaultValue: "Internship" })}</option>

          <option value="Volunteer">{t("postOpportunity.volunteer", { defaultValue: "Volunteer" })}</option>

          <option value="Remote">{t("postOpportunity.remote", { defaultValue: "Remote" })}</option>
        </select>

        <input
          placeholder={t("postOpportunity.salaryLabel", { defaultValue: "Salary" })}
          value={salary}
          onChange={(e) =>
            setSalary(
              e.target.value
            )
          }
          style={inputStyle}
        />
        <textarea
          placeholder={t("postOpportunity.descriptionLabel", { defaultValue: "Opportunity Description" })}
          value={description}
          onChange={(e) =>
            setDescription(
              e.target.value
            )
          }
          rows={6}
          style={inputStyle}
        />

        <textarea
          placeholder={t("postOpportunity.requirementsLabel", { defaultValue: "Requirements" })}
          value={requirements}
          onChange={(e) =>
            setRequirements(
              e.target.value
            )
          }
          rows={6}
          style={inputStyle}
        />

        <label
          style={{
            color: "#94a3b8",
          }}
        >
          {t("postOpportunity.deadlineLabel", { defaultValue: "Application Deadline" })}
        </label>

        <input
          type="date"
          value={deadline}
          onChange={(e) =>
            setDeadline(
              e.target.value
            )
          }
          style={inputStyle}
        />

        <div
          style={{
            background: "#0f172a",
            padding: "20px",
            borderRadius: "16px",
            marginTop: "20px",
          }}
        >
          <h3>
            {t("postOpportunity.rulesTitle", { defaultValue: "Recruiter Posting Rules" })}
          </h3>

          <ul
            style={{
              color: "#94a3b8",
              lineHeight: "1.9",
            }}
          >
            <li>
              {t("postOpportunity.starterRule", { defaultValue: "Starter plan: maximum 5 active opportunities." })}
            </li>

            <li>
              {t("postOpportunity.businessRule", { defaultValue: "Business plan: maximum 15 active opportunities." })}
            </li>

            <li>
              {t("postOpportunity.enterpriseRule", { defaultValue: "Enterprise plan: unlimited active opportunities." })}
            </li>

            <li>
              {t("postOpportunity.expiredRule", { defaultValue: "Expired subscriptions cannot publish new opportunities." })}
            </li>

            <li>
              {t("postOpportunity.moderationRule", { defaultValue: "Opportunities are reviewed automatically by Inclura moderation." })}
            </li>
          </ul>
        </div>

        <button
          onClick={
            submitOpportunity
          }
          disabled={loading}
          style={{
            marginTop: "30px",
            width: "100%",
            padding: "16px",
            borderRadius: "14px",
            border: "none",
            background: "#38bdf8",
            color: "white",
            fontWeight: "700",
            fontSize: "17px",
            cursor: "pointer",
          }}
        >
          {loading
            ? t("postOpportunity.posting", { defaultValue: "Posting Opportunity..." })
            : t("postOpportunity.publish", { defaultValue: "Publish Opportunity" })}
        </button>
      </div>
    </DashboardLayout>
  );
}

export default PostOpportunity;
