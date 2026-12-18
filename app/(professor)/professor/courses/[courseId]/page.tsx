import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { requireRole } from "@/lib/auth/session";
import { getCourseForProfessor } from "@/lib/data/courses";
import { listExamsForProfessor } from "@/lib/data/exams";
import { listBlockedStudents, type BlockedStudent } from "@/lib/data/lecture-unlocks";
import { unlockStudentOnLecture } from "@/lib/lectures/actions";
import { waitedLabel } from "@/lib/lectures/waited";
import { logger } from "@/lib/logger";
import { createExam } from "@/lib/exams/actions";
import { inviteStudent, removeStudent, revokeInvitation } from "@/lib/enrollments/actions";
import { Alert } from "@/components/ui/alert";
import { CardTitle } from "@/components/ui/card";
import { TextLink } from "@/components/ui/text-link";
import { BlockedStudents, type BlockedRow } from "@/components/lecture-lock/blocked-students";
import { PageHeader } from "@/components/ui/page-header";
import { BackLink } from "@/components/ui/back-link";
import { buttonClassName } from "@/components/ui/button";
import { RosterManager } from "@/components/roster-manager";
import { LectureListManager } from "@/components/lecture-list-manager";
import { AddLecture } from "@/components/add-lecture";
import { SyllabusManager } from "@/components/syllabus-manager";
import { SyllabusViewer } from "@/components/syllabus-viewer";
import { CourseMaterialsManager } from "@/components/course-materials-manager";
import { CourseMaterialForm } from "@/components/course-material-form";
import { ProfessorExamList } from "@/components/exams/professor-exam-list";
import { ExamForm } from "@/components/exams/exam-form";
import { CourseFrame } from "@/components/course/course-frame";
import { CourseSection } from "@/components/course/course-section";
import { sectionsFor, type SectionId } from "@/components/course/sections";

const paramsSchema = z.object({ courseId: z.uuid() });

export default async function ProfessorCoursePage({
  params,
}: {
  params: Promise<{ courseId: string }>;
}) {
  const parsed = paramsSchema.safeParse(await params);
  if (!parsed.success) notFound();

  const user = await requireRole("professor", "admin");
  // Ownership is enforced inside the query (admins bypass). Not-owned → 404.
  const course = await getCourseForProfessor(parsed.data.courseId, user);
  if (!course) notFound();

  // Ownership already verified by getCourseForProfessor above.
  const examList = await listExamsForProfessor(course.id);
  const published = course.lectures.filter((l) => l.status === "published").length;
  const enrolledCount = course.roster.enrolled.length;
  const invitedCount = course.roster.invited.length;

  // Students who used both attempts on a quick check question. A failed load
  // is shown as an error in its own block; it must not take the page down.
  let blocked: BlockedStudent[] = [];
  let blockedLoadFailed = false;
  try {
    blocked = await listBlockedStudents(course.id, user);
  } catch (err) {
    blockedLoadFailed = true;
    logger.error("blocked students list failed", { courseId: course.id, err: err instanceof Error ? err.message : String(err) });
  }
  const now = new Date();
  const blockedRows: BlockedRow[] = blocked.map((b) => ({
    lectureId: b.lectureId,
    lectureTitle: b.lectureTitle,
    studentId: b.studentId,
    label: b.name ?? b.email ?? "Student",
    email: b.name && b.email ? b.email : null,
    blockedAt: b.blockedAt.toISOString(),
    waited: waitedLabel(b.blockedAt, now),
  }));
  const blockedStudentCount = new Set(blocked.map((b) => b.studentId)).size;

  const publishedMaterials = course.materials.filter((m) => m.status === "published").length;
  const publishedExams = examList.filter((e) => e.status === "published").length;

  // Professors always see their add-content sections. The ORDER comes from the
  // shared section list, the same one the chips and sidebar read.
  const sections = sectionsFor("professor");

  const body: Record<SectionId, { status: string; node: React.ReactNode }> = {
    syllabus: {
      status: course.syllabusUploadedAt ? "Uploaded" : "Not uploaded",
      node: (
        <>
          <p className="mb-4 text-sm text-muted">
            One PDF, visible to students as soon as it&apos;s uploaded — there&apos;s no separate publish step.
          </p>
          <SyllabusManager
            courseId={course.id}
            uploadedAt={course.syllabusUploadedAt ? course.syllabusUploadedAt.toISOString() : null}
          />
          {course.syllabusUploadedAt && (
            <div className="mt-6 border-t border-hairline pt-4">
              <p className="mb-1 text-sm font-medium text-ink">Preview</p>
              <SyllabusViewer courseId={course.id} />
            </div>
          )}
        </>
      ),
    },
    lectures: {
      status: course.lectures.length === 0 ? "None yet" : `${published} of ${course.lectures.length} published`,
      node: (
        <>
          <LectureListManager courseId={course.id} lectures={course.lectures} />
          <AddBlock title="Add a lecture">
            <p className="mb-5 mt-1 text-sm text-muted">
              Upload a video or link a YouTube video, then publish it when you&apos;re ready. Students only see published lectures.
            </p>
            <AddLecture courseId={course.id} />
          </AddBlock>
        </>
      ),
    },
    materials: {
      status: course.materials.length === 0 ? "None yet" : `${publishedMaterials} of ${course.materials.length} published`,
      node: (
        <>
          <CourseMaterialsManager courseId={course.id} materials={course.materials} />
          <AddBlock title="Add a material">
            <p className="mb-5 mt-1 text-sm text-muted">
              Upload a file or add a link, then publish it when you&apos;re ready. Students only see published materials.
            </p>
            <CourseMaterialForm courseId={course.id} />
          </AddBlock>
        </>
      ),
    },
    exams: {
      status: examList.length === 0 ? "None yet" : `${publishedExams} of ${examList.length} published`,
      node: (
        <>
          <ProfessorExamList exams={examList} />
          <AddBlock title="Add an exam">
            <p className="mb-5 mt-1 text-sm text-muted">
              Start a draft, add questions in both languages, then publish. Students only see published exams.
            </p>
            <ExamForm action={createExam.bind(null, course.id)} submitLabel="Create draft" />
          </AddBlock>
        </>
      ),
    },
    students: {
      status: `${enrolledCount} enrolled${invitedCount > 0 ? ` · ${invitedCount} invited` : ""}${blockedStudentCount > 0 ? ` · ${blockedStudentCount} waiting to be unlocked` : ""}`,
      node: (
        <>
          <div id="blocked-students" className="mb-6 rounded-lg border border-hairline bg-canvas p-4 sm:p-5">
            <CardTitle as="h3">Waiting for you to unlock</CardTitle>
            <p className="mb-4 mt-1 text-sm text-muted">
              Students who used both attempts on a lecture&apos;s quick check question. They can&apos;t open the next lecture until you unlock it. They have to contact you outside the app.
            </p>
            {/* The action is re-validated and ownership + enrollment re-checked inside it. */}
            <BlockedStudents rows={blockedRows} unlock={unlockStudentOnLecture} loadError={blockedLoadFailed} />
          </div>
          {/* Bound ids are re-validated and ownership re-checked inside each action. */}
          <RosterManager
            roster={course.roster}
            invite={inviteStudent.bind(null, course.id)}
            remove={removeStudent.bind(null, course.id)}
            revoke={revokeInvitation.bind(null, course.id)}
          />
        </>
      ),
    },
  };

  return (
    <div className="space-y-6 sm:space-y-8">
      <PageHeader
        back={<BackLink href="/professor">Teaching</BackLink>}
        crumbs={[{ label: "Teaching", href: "/professor" }, { label: course.title }]}
        title={course.title}
        eyebrow={course.professorName ? `Taught by ${course.professorName}` : undefined}
        lead={course.description}
        actions={
          <Link href={`/professor/courses/${course.id}/edit`} className={buttonClassName("secondary")}>
            Edit details
          </Link>
        }
      />

      {blockedStudentCount > 0 && (
        <Alert tone="warning">
          {blockedStudentCount === 1 ? "1 student is" : `${blockedStudentCount} students are`} waiting for you to unlock a lecture.{" "}
          <TextLink href="#students">Review</TextLink>
        </Alert>
      )}

      <CourseFrame sections={sections}>
        {sections.map((s) => (
          <CourseSection key={s.id} id={s.id} courseId={course.id} view="professor" status={body[s.id].status}>
            {body[s.id].node}
          </CourseSection>
        ))}
      </CourseFrame>
    </div>
  );
}

/** The "Add …" form that sits under a section's list. */
function AddBlock({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mt-6 rounded-lg border border-hairline bg-canvas p-4 sm:p-5">
      <CardTitle as="h3">{title}</CardTitle>
      {children}
    </div>
  );
}
