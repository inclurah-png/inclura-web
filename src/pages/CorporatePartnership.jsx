import { useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";

import {
  addDoc,
  collection,
  getDocs,
  query,
  serverTimestamp,
  where,
} from "firebase/firestore";

import { auth, db } from "../firebase";
import { onAuthStateChanged } from "firebase/auth";

import DashboardLayout from "../components/DashboardLayout";

import { partnerships } from "../config";
import { useTranslation } from "react-i18next";

const CORPORATE_PARTNERSHIP = partnerships.corporate;

const REQUEST_STATUS = {
  SUBMITTED: "submitted",
  UNDER_REVIEW: "under_review",
  APPROVED: "approved",
  REJECTED: "rejected",
  ACTIVE: "active",
};

const CONTRACT_TYPES = [
  "Annual",
  "Two-Year",
  "Three-Year",
  "Custom",
];
function CorporatePartnership() {
  const { t } = useTranslation();

  const navigate = useNavigate();
  const location = useLocation();
  const prefill = location.state || {};

  const [currentUser, setCurrentUser] = useState(null);

useEffect(() => {
  const unsubscribe = onAuthStateChanged(auth, (user) => {
    setCurrentUser(user);
  });

  return unsubscribe;
}, []);
  
    const [loading,
    setLoading] =
    useState(false);

  const [error,
    setError] =
    useState("");

  const [success,
    setSuccess] =
    useState("");

  const [companyName,
    setCompanyName] =
    useState(prefill.organizationName || "");

  const [registrationNumber,
    setRegistrationNumber] =
    useState("");

  const [website,
    setWebsite] =
    useState(prefill.website || "");

  const [industry,
    setIndustry] =
    useState(prefill.category || "");

  const [contactName,
    setContactName] =
    useState(prefill.fullName || "");

  const [contactEmail,
    setContactEmail] =
    useState(prefill.email || "");

  const [contactPhone,
    setContactPhone] =
    useState(prefill.phone || "");

  const [position,
    setPosition] =
    useState("");

  const [country,
    setCountry] =
    useState("");

  const [province, setProvince] = useState("");

  const [city,
    setCity] =
    useState("");

  const [address,
    setAddress] =
    useState("");

  const [contractType,
    setContractType] =
    useState("Annual");

  const [companyClassification,
  setCompanyClassification] =
  useState("Startup");

  const [estimatedEmployees,
    setEstimatedEmployees] =
    useState("");

  const [businessNeeds,
    setBusinessNeeds] =
    useState(prefill.verificationType ? `Inclura verification type: ${prefill.verificationType}` : "");

  const partnershipFee =
    useMemo(() => {

      return CORPORATE_PARTNERSHIP;

    }, []);

  const [acceptedTerms,
    setAcceptedTerms] =
    useState(false);

  const [acceptedPrivacy,
    setAcceptedPrivacy] =
    useState(false);

  const [acceptedSecurity,
    setAcceptedSecurity] =
    useState(false);

    const [timeline] = useState([
    { title: "Application Submitted", status: "Completed" },
    { title: "Corporate Security Review", status: "Pending" },
    { title: "Accessibility Review", status: "Pending" },
    { title: "Compliance Review", status: "Pending" },
    { title: "Corporate Approval", status: "Pending" },
  ]);

const [reviewProgress,
    setReviewProgress] =
    useState({
      application: true,
      security: false,
      compliance: false,
      accessibility: false,
      approval: false,
    });
    
    const securityLayers = [

    "IFSE Corporate Identity Verification",

    "Corporate Fraud Detection",

    "Accessibility Compliance",

    "Business Compliance Screening",

    "AI Risk Assessment",

    "Administrator Review",

  ];

  const corporateBenefits = [

    "Verified Corporate Profile",

    "Business Analytics",

    "Priority Support",

    "Accessibility Suite",

    "Corporate Security",

    "API Integration",

    "Compliance Assistance",

    "Dedicated Account Manager",

  ];
    
    const handleSubmit =
    async (e) => {

      e.preventDefault();

      setError("");

      setSuccess("");

      if (!currentUser) {

        setError(
          t("corporatePartnership.errors.signIn")
        );

        return;

      }

      if (
        !acceptedTerms ||
        !acceptedPrivacy ||
        !acceptedSecurity
      ) {

        setError(
          t("corporatePartnership.errors.agreements")
        );

        return;

      }

      setLoading(true);

      try {
                const ownCorporateQuery = query(
          collection(db, "corporatePartnerships"),
          where("userId", "==", currentUser.uid)
        );
        const ownCorporateSnapshot = await getDocs(ownCorporateQuery);
        const normalizedCompany = companyName.trim().toLowerCase();
        const companyExists = ownCorporateSnapshot.docs.some((item) =>
          String(item.data().companyName || "").trim().toLowerCase() === normalizedCompany
        );
                if (
          companyExists
        ) {

          await addDoc(
            collection(
              db,
              "ifseSecurityEvents"
            ),
            {
              eventType:
                "duplicate_company",

              partnershipType:
                "corporate",

              companyName,

              userId:
                currentUser.uid,

              source: "member_submission",

              severity:
                "high",

              automaticAssessment:
                true,

              requiresManualReview:
                true,

              reviewed:
                false,

              createdAt:
                serverTimestamp(),
            }
          );

          setError(
            t("corporatePartnership.errors.duplicateCompany")
          );

          setLoading(false);

          return;

        }
                const normalizedContactEmail = contactEmail.trim().toLowerCase();
        const emailExists = ownCorporateSnapshot.docs.some((item) =>
          String(item.data().contactEmail || "").trim().toLowerCase() === normalizedContactEmail
        );
                if (
          emailExists
        ) {

          await addDoc(
            collection(
              db,
              "ifseSecurityEvents"
            ),
            {
              eventType:
                "duplicate_contact_email",

              partnershipType:
                "corporate",

              contactEmail,

              userId:
                currentUser.uid,

              source: "member_submission",

              severity:
                "medium",

              automaticAssessment:
                true,

              requiresManualReview:
                true,

              reviewed:
                false,

              createdAt:
                serverTimestamp(),
            }
          );

          setError(
            t("corporatePartnership.errors.duplicateEmail")
          );

          setLoading(false);

          return;

        }
        const corporateId =
`COR-${Date.now()}-${Math.random()
  .toString(36)
  .substring(2, 8)
  .toUpperCase()}`;

                const docRef =
          await addDoc(
            collection(
              db,
              "corporatePartnerships"
            ),
            {
  companyName,

  registrationNumber,

  website,

  industry,

  companyClassification,
              
              contactName,

              contactEmail,

              contactPhone,

              position,

              country,

              province,

              city,

              address,

              contractType,

              estimatedEmployees,

              businessNeeds,

              requestStatus:
                REQUEST_STATUS.SUBMITTED,

              verificationStatus:
"Awaiting IFSE Review",

approvalStatus:
"Not Approved",

contractStatus:
"Inactive",

              reviewProgress,

timeline,

userId:
currentUser.uid,

corporateId,

createdAt:
serverTimestamp(),

updatedAt:
  serverTimestamp(),


              securityLayers,

corporateBenefits,
              
            }
          );

        const partnershipId =
          docRef.id;
                const timelineStages = [

{
title: "Application Submitted",
status: "Completed",
},

{
title: "Security Review",
status: "Pending",
},

{
title: "Accessibility Review",
status: "Pending",
},

{
title: "Compliance Review",
status: "Pending",
},

{
title: "Executive Approval",
status: "Pending",
},

{
title: "Activation",
status: "Pending",
},

];

for (const stage of timelineStages) {

await addDoc(

collection(
db,
"corporateTimeline"
),

{

partnershipId,

corporateId,

partnershipType:
"corporate",

...stage,

createdAt:
serverTimestamp(),

}

);

}
                await addDoc(
  collection(
    db,
    "ifseSecurityEvents"
  ),
  {
    eventType:
      "corporate_partnership_created",

    partnershipId,

    partnershipType:
      "corporate",

    corporateId,

    userId:
      currentUser.uid,

    source: "member_submission",

    companyName,

    assessmentStatus: "pending_server_review",

    reviewed: false,

    createdAt:
      serverTimestamp(),
  }
);
                setSuccess(
          t("corporatePartnership.success")
        );

        navigate(`/partnership-status/corporate/${partnershipId}`);
              }

      catch (err) {

        console.error(err);

        setError(
          t("corporatePartnership.errors.submit")
        );

      }

      finally {

        setLoading(false);

      }

    };

    return (

      <DashboardLayout>

        <div className="corporate-partnership-page">

          <header className="corporate-header">

            <h1>

              {t("corporatePartnership.title")}

            </h1>

            <p>

              {t("corporatePartnership.intro")}

            </p>

          </header>

          {error && (

            <div className="error-message">

              {error}

            </div>

          )}

          {success && (

            <div className="success-message">

              {success}

            </div>

          )}

          <form onSubmit={handleSubmit}>
                      <section className="corporate-information">

            <h2>

              {t("corporatePartnership.companyInformation")}

            </h2>
                                    <div className="form-group">

              <label>

                {t("corporatePartnership.companyName")}

              </label>

              <input
                type="text"
                value={companyName}
                onChange={(e) =>
                  setCompanyName(
                    e.target.value
                  )
                }
                required
              />

            </div>

            <div className="form-group">

              <label>

                {t("corporatePartnership.registrationNumber")}

              </label>

              <input
                type="text"
                value={registrationNumber}
                onChange={(e) =>
                  setRegistrationNumber(
                    e.target.value
                  )
                }
                required
              />

            </div>

            <div className="form-group">

              <label>

                {t("corporatePartnership.website")}

              </label>

              <input
                type="url"
                value={website}
                onChange={(e) =>
                  setWebsite(
                    e.target.value
                  )
                }
                placeholder="https://example.com"
              />

            </div>

            <div className="form-group">

              <label>

                {t("corporatePartnership.industry")}

              </label>

              <input
                type="text"
                value={industry}
                onChange={(e) =>
                  setIndustry(
                    e.target.value
                  )
                }
                required
              />

            </div>

          </section>
            <div className="form-group">

  <label>

    {t("corporatePartnership.classification")}

  </label>

<select
  value={companyClassification}
  onChange={(e) =>
    setCompanyClassification(
      e.target.value
    )
  }
>
    <option value="Startup">
      {t("corporatePartnership.classifications.startup")}
    </option>

    <option value="Small Business">
      {t("corporatePartnership.classifications.smallBusiness")}
    </option>

    <option value="Incorporated Trustee">
      {t("corporatePartnership.classifications.trustee")}
    </option>

    <option value="Limited Company">
      {t("corporatePartnership.classifications.limited")}
    </option>

    <option value="PLC">
      {t("corporatePartnership.classifications.plc")}
    </option>
  </select>

</div>

          <section className="corporate-contact">

            <h2>

              {t("corporatePartnership.contactInformation")}

            </h2>

            <div className="form-group">

              <label>

                {t("corporatePartnership.contactName")}

              </label>

              <input
                type="text"
                value={contactName}
                onChange={(e) =>
                  setContactName(
                    e.target.value
                  )
                }
                required
              />

            </div>

            <div className="form-group">

              <label>

                {t("corporatePartnership.contactEmail")}

              </label>

              <input
                type="email"
                value={contactEmail}
                onChange={(e) =>
                  setContactEmail(
                    e.target.value
                  )
                }
                required
              />

            </div>

            <div className="form-group">

              <label>

                {t("corporatePartnership.contactPhone")}

              </label>

              <input
                type="tel"
                value={contactPhone}
                onChange={(e) =>
                  setContactPhone(
                    e.target.value
                  )
                }
                required
              />

            </div>

            <div className="form-group">

              <label>

                {t("corporatePartnership.position")}

              </label>

              <input
                type="text"
                value={position}
                onChange={(e) =>
                  setPosition(
                    e.target.value
                  )
                }
                required
              />

            </div>

            <div className="form-group">

              <label>

                {t("corporatePartnership.country")}

              </label>

              <input
                type="text"
                value={country}
                onChange={(e) =>
                  setCountry(
                    e.target.value
                  )
                }
                required
              />

            </div>

<div className="form-group">

  <label>
    {t("corporatePartnership.province")}
  </label>

  <input
    type="text"
    value={province}
    onChange={(e) =>
      setProvince(e.target.value)
    }
    required
  />

</div>

            <div className="form-group">

              <label>

                {t("corporatePartnership.city")}

              </label>

              <input
                type="text"
                value={city}
                onChange={(e) =>
                  setCity(
                    e.target.value
                  )
                }
                required
              />

            </div>

            <div className="form-group">

              <label>

                {t("corporatePartnership.address")}

              </label>

              <textarea
                rows={3}
                value={address}
                onChange={(e) =>
                  setAddress(
                    e.target.value
                  )
                }
                required
              />

            </div>

          </section>
                      <section className="corporate-contract">

            <h2>

              {t("corporatePartnership.details")}

            </h2>

            <div className="form-group">

              <label>

                {t("corporatePartnership.contractType")}

              </label>

              <select
                value={contractType}
                onChange={(e) =>
                  setContractType(
                    e.target.value
                  )
                }
              >

                {CONTRACT_TYPES.map(
                  (type) => (

                    <option
                      key={type}
                      value={type}
                    >

                      {t(`corporatePartnership.contracts.${type === "Annual" ? "annual" : type === "Two-Year" ? "twoYear" : type === "Three-Year" ? "threeYear" : "custom"}`)}

                    </option>

                  )
                )}

              </select>

            </div>

            <div className="form-group">

              <label>

                {t("corporatePartnership.employees")}

              </label>

              <input
                type="number"
                value={estimatedEmployees}
                onChange={(e) =>
                  setEstimatedEmployees(
                    e.target.value
                  )
                }
              />

            </div>

            <div className="form-group">

              <label>

                {t("corporatePartnership.businessNeeds")}

              </label>

              <textarea
                rows={5}
                value={businessNeeds}
                onChange={(e) =>
                  setBusinessNeeds(
                    e.target.value
                  )
                }
              />

            </div>

          </section>

            <section className="corporate-documents">

  <h2>

    {t("corporatePartnership.documents")}

  </h2>

  <ul>

    <li>{t("corporatePartnership.document.registration")}</li>

    <li>{t("corporatePartnership.document.articles")}</li>

    <li>{t("corporatePartnership.document.tin")}</li>

    <li>{t("corporatePartnership.document.address")}</li>

    <li>{t("corporatePartnership.document.directors")}</li>

    <li>{t("corporatePartnership.document.bank")}</li>

    <li>{t("corporatePartnership.document.accessibility")}</li>

  </ul>

</section>

          <section className="corporate-summary">

            <h2>

              {t("corporatePartnership.summary")}

            </h2>

            <p>

              <strong>

                {t("corporatePartnership.pricingModel")}

              </strong>{" "}

              {partnershipFee.pricingModel}

            </p>

<p>

  <strong>

    {t("corporatePartnership.annualFee")}

  </strong>{" "}

  {partnershipFee.yearlyUSD
    ? `$${partnershipFee.yearlyUSD.toLocaleString()}`
    : t("corporatePartnership.negotiationBased")}

</p>

            <p>

              <strong>

                {t("corporatePartnership.billing")}

              </strong>{" "}

              {t("corporatePartnership.annualContract")}

            </p>

          </section>

          <section className="corporate-benefits">

            <h2>

              {t("corporatePartnership.benefits")}

            </h2>

            <ul>

              {corporateBenefits.map(
                (benefit) => (

                  <li key={benefit}>

                    {t(`corporatePartnership.benefit.${["Verified Corporate Profile","Business Analytics","Priority Support","Accessibility Suite","Corporate Security","API Integration","Compliance Assistance","Dedicated Account Manager"].indexOf(benefit)}`)}

                  </li>

                )
              )}

            </ul>

          </section>
                      <section className="corporate-security">

            <h2>

              {t("corporatePartnership.reviewAreas")}

            </h2>
            <p>{t("corporatePartnership.reviewAreasNote")}</p>

            <ul>

              {securityLayers.map(
                (layer) => (

                  <li key={layer}>

                    {t(`corporatePartnership.security.${["IFSE Corporate Identity Verification","Corporate Fraud Detection","Accessibility Compliance","Business Compliance Screening","AI Risk Assessment","Administrator Review"].indexOf(layer)}`)}

                  </li>

                )
              )}

            </ul>

          </section>

          <section className="corporate-review-progress">

            <h2>

              {t("corporatePartnership.reviewProgress")}

            </h2>

            

            <p>{t("corporatePartnership.progressNote")}</p>

            <ul>

              <li>

                {t("corporatePartnership.application")}
                {reviewProgress.application ? " ✔" : " ○"}

              </li>

              <li>

                {t("corporatePartnership.securityReview")}
                {reviewProgress.security ? " ✔" : " ○"}

              </li>

              <li>

                {t("corporatePartnership.complianceReview")}
                {reviewProgress.compliance ? " ✔" : " ○"}

              </li>

              <li>

                {t("corporatePartnership.accessibilityReview")}
                {reviewProgress.accessibility ? " ✔" : " ○"}

              </li>

              <li>

                {t("corporatePartnership.finalApproval")}
                {reviewProgress.approval ? " ✔" : " ○"}

              </li>

            </ul>

          </section>

          

          <section className="corporate-agreements">

            <h2>

              {t("corporatePartnership.agreements")}

            </h2>

            <div className="form-group">

              <label>

                <input
                  type="checkbox"
                  checked={acceptedTerms}
                  onChange={(e) =>
                    setAcceptedTerms(
                      e.target.checked
                    )
                  }
                />

                {" "}
                {t("corporatePartnership.agreeTerms")}

              </label>

            </div>

            <div className="form-group">

              <label>

                <input
                  type="checkbox"
                  checked={acceptedPrivacy}
                  onChange={(e) =>
                    setAcceptedPrivacy(
                      e.target.checked
                    )
                  }
                />

                {" "}
                {t("corporatePartnership.agreePrivacy")}

              </label>

            </div>

            <div className="form-group">

              <label>

                <input
                  type="checkbox"
                  checked={acceptedSecurity}
                  onChange={(e) =>
                    setAcceptedSecurity(
                      e.target.checked
                    )
                  }
                />

                {" "}
                {t("corporatePartnership.agreeSecurity")}

              </label>

            </div>

          </section>

          <div className="corporate-actions">

            <button
              type="submit"
              disabled={
                loading ||
                !acceptedTerms ||
                !acceptedPrivacy ||
                !acceptedSecurity
              }
            >

              {loading
                ? t("corporatePartnership.submitting")
                : t("corporatePartnership.submit")}

            </button>

            <button
              type="button"
              onClick={() =>
                navigate("/verification-center")
              }
            >

              {t("corporatePartnership.cancel")}

            </button>

          </div>

        </form>

        <footer className="corporate-footer">

          <p>

            {t("corporatePartnership.footer")}

          </p>

        </footer>

      </div>

    </DashboardLayout>

  );

}

export default CorporatePartnership;
