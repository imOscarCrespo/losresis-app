import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import * as WebBrowser from "expo-web-browser";
import { Icon } from "../components/Icon";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { HeroScreenLayout } from "../components/HeroScreenLayout";
import { LinkifiedText } from "../components/LinkifiedText";
import { ConfirmationModal } from "../components/ConfirmationModal";
import {
  deleteCourse,
  getCourseById,
  toggleCourseLike,
} from "../services/lectureService";
import { getCurrentUser, getUserProfile } from "../services/authService";
import {
  cancelCourseEnrollment,
  checkInCourse,
  enrollInCourse,
  getCourseEnrollmentSummary,
  submitCourseSurvey,
  submitCourseSurveyAnswers,
} from "../services/courseEnrollmentService";
import { exportCourseCertificateToPdf } from "../services/courseCertificatePdfService";
import { CourseSurveyModal } from "../components/courses/CourseSurveyModal";
import {
  getCourseDocumentUrl,
  getCourseDocuments,
} from "../services/courseDocumentService";
import { formatDateOnly, formatShortDate } from "../utils/dateUtils";
import { openURL } from "../utils/courseUtils";
import { classifyCourseLoadError } from "../utils/agendaCourseLink";
import { describeCourseAttendance } from "../utils/courseMinAttendance";
import {
  buildSurveyAnswersPayload,
  describeCourseSurvey,
  surveyFormFor,
} from "../utils/courseSurvey";
import {
  checkinSuccessMessage,
  describeCourseSessions,
  todaySessions,
} from "../utils/courseSessions";
import posthogLogger from "../services/posthogService";
import { getSpecialityByIdFromCatalog } from "../services/staticCatalogService";
import { formatCourseSpecialities } from "../utils/courseSpecialities";

const PRIMARY = "#670CF5";
const SECONDARY = "#00BD7C";
const ACCENT = "#1B0977";
const BG_LIGHT = "#F8F9FE";
const CARD_BORDER = "#F1F5F9";
const MUTED = "#64748B";
const MUTED_LIGHT = "#94A3B8";
const DANGER = "#EF4444";

function InfoPill({ icon, text, accent = "purple" }) {
  return (
    <View
      style={[
        styles.infoPill,
        accent === "purple" && styles.infoPillPurple,
        accent === "green" && styles.infoPillGreen,
        accent === "blue" && styles.infoPillBlue,
      ]}
    >
      <Icon
        name={icon}
        size={16}
        color={
          accent === "purple"
            ? PRIMARY
            : accent === "green"
              ? SECONDARY
              : "#2563EB"
        }
      />
      <Text
        style={[
          styles.infoPillText,
          accent === "purple" && styles.infoPillTextPurple,
          accent === "green" && styles.infoPillTextGreen,
          accent === "blue" && styles.infoPillTextBlue,
        ]}
      >
        {text}
      </Text>
    </View>
  );
}

function SectionCard({ title, children }) {
  return (
    <View style={styles.section}>
      <Text style={styles.sectionLabel}>{title}</Text>
      <View style={styles.sectionCard}>{children}</View>
    </View>
  );
}

function InfoRow({ icon, label, value }) {
  return (
    <View style={styles.infoRow}>
      <View style={styles.infoIconWrap}>
        <Icon name={icon} size={15} color={PRIMARY} />
      </View>
      <View style={styles.infoCopy}>
        <Text style={styles.infoLabel}>{label}</Text>
        <Text style={styles.infoValue}>{value}</Text>
      </View>
    </View>
  );
}

const SESSION_STATUS_LABEL = {
  attended: "Asistencia registrada",
  pending: "Pendiente",
  missed: "No asistió",
};

export default function CourseDetailScreen({
  courseId,
  onBack,
  onEdit,
  onDelete,
  // Texto del botón de volver en los estados de error (p. ej. desde la Agenda).
  backLabel = "Volver a cursos",
  // Código de fichaje que llega por deep link (losresis://course-checkin).
  checkinCode = null,
  onCheckinCodeConsumed,
}) {
  const insets = useSafeAreaInsets();
  const [course, setCourse] = useState(null);
  const [loading, setLoading] = useState(true);
  // null, "unavailable" (borrado o ya no visible) o "failed" (sin conexión…).
  const [error, setError] = useState(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [currentUserId, setCurrentUserId] = useState(null);
  const [favoriteLoading, setFavoriteLoading] = useState(false);
  const [summary, setSummary] = useState(null);
  const [summaryFailed, setSummaryFailed] = useState(false);
  const [enrollmentBusy, setEnrollmentBusy] = useState(false);
  const [cancelVisible, setCancelVisible] = useState(false);
  const [checkinVisible, setCheckinVisible] = useState(false);
  const [codeInput, setCodeInput] = useState("");
  const [checkingIn, setCheckingIn] = useState(false);
  const [checkinError, setCheckinError] = useState(null);
  const [enrollmentMessage, setEnrollmentMessage] = useState(null);
  // PDFs del organizador. Si no se pueden cargar (sin conexión) se queda vacío:
  // nunca se enseña un PDF como disponible sin haberlo leído.
  const [documents, setDocuments] = useState([]);
  const [openingDocumentId, setOpeningDocumentId] = useState(null);
  const consumedCheckinCodeRef = useRef(null);
  const [surveyVisible, setSurveyVisible] = useState(false);
  const [downloadingCertificate, setDownloadingCertificate] = useState(false);

  const isInApp = course?.enrollment_mode === "in_app";

  useEffect(() => {
    posthogLogger.logScreen("CourseDetailScreen", { courseId });
  }, [courseId]);

  useEffect(() => {
    const loadUser = async () => {
      try {
        const { success, user } = await getCurrentUser();
        if (success && user) {
          setCurrentUserId(user.id);
        }
      } catch (err) {
        console.error("Error loading current user:", err);
      }
    };

    loadUser();
  }, []);

  useEffect(() => {
    const loadCourse = async () => {
      if (!courseId) {
        setError("unavailable");
        setLoading(false);
        return;
      }

      try {
        setLoading(true);
        setError(null);
        const fetchedCourse = await getCourseById(courseId, currentUserId);
        setCourse(fetchedCourse);
      } catch (err) {
        console.error("Error fetching course:", err);
        setCourse(null);
        setError(classifyCourseLoadError(err));
      } finally {
        setLoading(false);
      }
    };

    loadCourse();
  }, [courseId, currentUserId, reloadKey]);

  useEffect(() => {
    let cancelled = false;
    setDocuments([]);
    getCourseDocuments(courseId).then((result) => {
      if (!cancelled) setDocuments(result.data);
    });
    return () => {
      cancelled = true;
    };
  }, [courseId]);

  // La URL se firma en el momento: caduca enseguida y apunta siempre al PDF vigente.
  const handleOpenDocument = useCallback(
    async (document) => {
      setOpeningDocumentId(document.id);
      const url = await getCourseDocumentUrl(document.storage_path);
      setOpeningDocumentId(null);
      if (!url) {
        Alert.alert(
          "No se ha podido abrir el PDF",
          "Comprueba tu conexión e inténtalo de nuevo."
        );
        return;
      }
      posthogLogger.capture("course_document_opened", {
        course_id: courseId,
        kind: document.kind,
      });
      try {
        await WebBrowser.openBrowserAsync(url);
      } catch (err) {
        console.error("Error opening course document:", err);
        Alert.alert("No se ha podido abrir el PDF", "Inténtalo de nuevo.");
      }
    },
    [courseId]
  );

  const loadSummary = useCallback(async () => {
    if (!courseId) return null;
    const result = await getCourseEnrollmentSummary(courseId);
    if (result.success) {
      setSummary(result.data);
      setSummaryFailed(false);
      return result.data;
    }
    setSummaryFailed(true);
    return null;
  }, [courseId]);

  useEffect(() => {
    if (isInApp && currentUserId) {
      loadSummary();
    } else {
      setSummary(null);
    }
  }, [isInApp, currentUserId, loadSummary]);

  const runCheckIn = useCallback(
    async (code, method) => {
      setCheckingIn(true);
      setCheckinError(null);
      const result = await checkInCourse(courseId, code);
      setCheckingIn(false);

      if (!result.success) {
        return { ok: false, error: result.error };
      }

      if (result.data?.status === "checked_in") {
        posthogLogger.capture("course_checked_in", {
          course_id: courseId,
          method,
        });
      }
      setEnrollmentMessage({
        kind: "success",
        text: checkinSuccessMessage(result.data),
      });
      await loadSummary();
      return { ok: true, error: null };
    },
    [courseId, loadSummary]
  );

  // Deep link: se ficha en cuanto el curso está cargado. El código caduca en
  // menos de un minuto, así que se consume una sola vez y no se persiste.
  useEffect(() => {
    if (!checkinCode) {
      // Consumido (o sin enlace): un nuevo escaneo del mismo QR vuelve a fichar.
      consumedCheckinCodeRef.current = null;
      return;
    }
    if (!course || !currentUserId) return;
    if (consumedCheckinCodeRef.current === checkinCode) return;
    consumedCheckinCodeRef.current = checkinCode;
    onCheckinCodeConsumed?.();

    (async () => {
      const { ok, error: checkinFailure } = await runCheckIn(checkinCode, "deep_link");
      if (!ok) {
        // Sin modal abierto: el error se enseña junto al botón del curso.
        setEnrollmentMessage({ kind: "error", text: checkinFailure });
      }
    })();
  }, [checkinCode, course, currentUserId, onCheckinCodeConsumed, runCheckIn]);

  const handleEnroll = useCallback(async () => {
    if (!currentUserId) {
      Alert.alert("Inicia sesión", "Necesitas haber iniciado sesión para inscribirte.");
      return;
    }
    setEnrollmentBusy(true);
    setEnrollmentMessage(null);
    const result = await enrollInCourse(courseId);
    setEnrollmentBusy(false);
    if (!result.success) {
      setEnrollmentMessage({ kind: "error", text: result.error });
      await loadSummary();
      return;
    }
    if (result.data?.status === "enrolled") {
      posthogLogger.capture("course_enrolled", { course_id: courseId });
    }
    setEnrollmentMessage({
      kind: "success",
      text: "Inscripción hecha. Hemos añadido los días del curso a tu agenda.",
    });
    await loadSummary();
  }, [courseId, currentUserId, loadSummary]);

  const handleConfirmCancel = useCallback(async () => {
    setCancelVisible(false);
    setEnrollmentBusy(true);
    setEnrollmentMessage(null);
    const result = await cancelCourseEnrollment(courseId);
    setEnrollmentBusy(false);
    if (!result.success) {
      setEnrollmentMessage({ kind: "error", text: result.error });
      await loadSummary();
      return;
    }
    posthogLogger.capture("course_enrollment_cancelled", { course_id: courseId });
    setEnrollmentMessage({ kind: "success", text: "Has cancelado tu inscripción." });
    await loadSummary();
  }, [courseId, loadSummary]);

  const openCheckinModal = useCallback(() => {
    setCodeInput("");
    setCheckinError(null);
    setCheckinVisible(true);
  }, []);

  const handleSubmitCode = useCallback(async () => {
    if (codeInput.length !== 6 || checkingIn) return;
    const { ok, error: checkinFailure } = await runCheckIn(codeInput, "code");
    if (ok) {
      setCheckinVisible(false);
    } else {
      setCheckinError(checkinFailure);
    }
  }, [codeInput, checkingIn, runCheckIn]);

  const attendance = useMemo(() => describeCourseAttendance(summary), [summary]);
  const survey = useMemo(() => describeCourseSurvey(summary), [summary]);
  // Con la pantalla abierta al acabar la última sesión, la encuesta aparece sola.
  useEffect(() => {
    if (survey?.kind !== "pending" || !summary?.survey_opens_at) return undefined;
    const wait = new Date(summary.survey_opens_at).getTime() - Date.now();
    if (!(wait > 0 && wait < 12 * 60 * 60 * 1000)) return undefined;
    const timer = setTimeout(() => {
      loadSummary();
    }, wait + 2000);
    return () => clearTimeout(timer);
  }, [survey?.kind, summary?.survey_opens_at, loadSummary]);
  const surveyForm = useMemo(() => surveyFormFor(summary), [summary]);
  const sessionRows = useMemo(() => describeCourseSessions(summary), [summary]);
  const sessionsToday = useMemo(() => todaySessions(summary), [summary]);
  // Hoy puede haber varias sesiones: queda por fichar mientras falte alguna.
  const attendedToday = sessionsToday.length
    ? sessionsToday.every((s) => s.status === "attended")
    : Boolean(summary?.today && summary?.attended_dates?.includes(summary.today));
  const checkinOpenToday = sessionsToday.length
    ? sessionsToday.some((s) => s.checkinOpen && s.status !== "attended")
    : Boolean(summary?.checkin_open_now);
  const seatsLeft =
    summary?.seats_available != null
      ? Math.max(0, summary.seats_available - (summary.enrolled_count ?? 0))
      : null;

  const sortedDates = useMemo(
    () => (Array.isArray(course?.event_dates) ? [...course.event_dates].sort() : []),
    [course?.event_dates]
  );

  const dateLabel = useMemo(() => {
    if (sortedDates.length === 0) return "Sin fecha";
    if (sortedDates.length === 1) return formatDateOnly(sortedDates[0]);
    return `${formatDateOnly(sortedDates[0])} - ${formatDateOnly(
      sortedDates[sortedDates.length - 1]
    )}`;
  }, [sortedDates]);

  const quickStats = useMemo(
    () =>
      [
        { key: "date", icon: "calendar-outline", label: dateLabel, accent: "purple" },
        course?.teaching_hours
          ? {
              key: "hours",
              icon: "time-outline",
              label: course.teaching_hours,
              accent: "blue",
            }
          : null,
        course?.price_text
          ? {
              key: "price",
              icon: "cash-outline",
              label: course.price_text,
              accent: "green",
            }
          : null,
        course?.seats_available != null && course?.seats_available !== ""
          ? {
              key: "seats",
              icon: "people-outline",
              label: `${course.seats_available} plazas`,
              accent: "purple",
            }
          : null,
      ].filter(Boolean),
    [course?.price_text, course?.seats_available, course?.teaching_hours, dateLabel]
  );

  const canEditCourse = Boolean(
    currentUserId && course?.created_by_id && currentUserId === course.created_by_id
  );

  const handleSubmitSurvey = useCallback(
    async (answers) => {
      // Base con plantillas: preguntas del curso y RPC nueva. Base anterior:
      // la encuesta fija y la RPC de siempre.
      const result = surveyForm.dynamic
        ? await submitCourseSurveyAnswers(
            courseId,
            buildSurveyAnswersPayload(answers, surveyForm.questions)
          )
        : await submitCourseSurvey(courseId, answers);
      if (!result.success) {
        // Puede haber cambiado algo (asistencia, fecha): se refresca el bloque.
        await loadSummary();
        return { ok: false, error: result.error };
      }
      if (result.data?.status === "submitted") {
        posthogLogger.capture("course_survey_submitted", {
          course_id: courseId,
          overall_rating: answers.overall_rating ?? null,
          would_recommend: answers.would_recommend ?? null,
          custom_questions: surveyForm.dynamic,
        });
      }
      setSurveyVisible(false);
      setEnrollmentMessage({
        kind: "success",
        text: "Gracias por tu opinión. Ya puedes descargar tu certificado de asistencia.",
      });
      await loadSummary();
      return { ok: true, error: null };
    },
    [courseId, loadSummary, surveyForm]
  );

  const handleDownloadCertificate = useCallback(async () => {
    if (survey?.kind !== "certificate" || downloadingCertificate) return;
    setDownloadingCertificate(true);
    try {
      const { profile } = currentUserId
        ? await getUserProfile(currentUserId)
        : { profile: null };
      const residentName =
        profile?.full_name ||
        [profile?.name, profile?.surname].filter(Boolean).join(" ") ||
        "";
      await exportCourseCertificateToPdf({
        certificate: survey.certificate,
        summary,
        course,
        residentName,
      });
      posthogLogger.capture("course_certificate_downloaded", { course_id: courseId });
    } catch (err) {
      console.error("Error exporting course certificate:", err);
      Alert.alert("No se ha podido generar el certificado", "Inténtalo de nuevo.");
    } finally {
      setDownloadingCertificate(false);
    }
  }, [course, courseId, currentUserId, downloadingCertificate, summary, survey]);

  const handleRegister = useCallback(() => {
    if (course?.registration_url) {
      openURL(course.registration_url);
    }
  }, [course?.registration_url]);

  const handleDelete = useCallback(() => {
    if (!course?.id) return;

    Alert.alert(
      "Eliminar curso",
      "Esta acción eliminará el curso y no se puede deshacer.",
      [
        { text: "Cancelar", style: "cancel" },
        {
          text: "Eliminar",
          style: "destructive",
          onPress: async () => {
            try {
              await deleteCourse(course.id);
              onDelete?.(course.id);
            } catch (err) {
              console.error("Error deleting course:", err);
              Alert.alert("Error", "No se pudo eliminar el curso.");
            }
          },
        },
      ]
    );
  }, [course?.id, onDelete]);

  const handleToggleFavorite = useCallback(async () => {
    if (!course?.id || favoriteLoading) {
      return;
    }

    if (!currentUserId) {
      Alert.alert(
        "Inicia sesión",
        "Necesitas haber iniciado sesión para guardar cursos."
      );
      return;
    }

    try {
      setFavoriteLoading(true);
      const liked = await toggleCourseLike(currentUserId, course.id);
      setCourse((prev) =>
        prev
          ? {
              ...prev,
              is_liked: liked,
            }
          : prev
      );
    } catch (err) {
      console.error("Error toggling course like:", err);
      Alert.alert("Error", "No se pudo guardar el curso.");
    } finally {
      setFavoriteLoading(false);
    }
  }, [course?.id, currentUserId, favoriteLoading]);

  if (loading) {
    return (
      <View style={styles.stateContainer}>
        <ActivityIndicator size="large" color={PRIMARY} />
        <Text style={styles.stateText}>Cargando curso...</Text>
      </View>
    );
  }

  if (error || !course) {
    const canRetry = error === "failed";
    return (
      <View style={styles.stateContainer} testID="course-detail-error">
        <View style={styles.stateIconWrap}>
          <Icon name="alert-circle-outline" size={32} color={DANGER} />
        </View>
        <Text style={styles.stateTitle}>
          {canRetry
            ? "No se ha podido cargar el curso"
            : "Este curso ya no está disponible"}
        </Text>
        <Text style={styles.stateText}>
          {canRetry
            ? "Comprueba tu conexión e inténtalo de nuevo."
            : "Puede que se haya eliminado o que ya no esté publicado."}
        </Text>
        {canRetry ? (
          <TouchableOpacity
            style={styles.secondaryButton}
            onPress={() => setReloadKey((key) => key + 1)}
          >
            <Text style={styles.secondaryButtonText}>Reintentar</Text>
          </TouchableOpacity>
        ) : null}
        <TouchableOpacity style={styles.secondaryButton} onPress={onBack}>
          <Text style={styles.secondaryButtonText}>{backLabel}</Text>
        </TouchableOpacity>
      </View>
    );
  }

  const specialitiesText = formatCourseSpecialities(
    course,
    getSpecialityByIdFromCatalog
  );

  return (
    <HeroScreenLayout
      title="Cursos"
      onBack={onBack}
      overlay={
        <>
          <ConfirmationModal
            visible={cancelVisible}
            title="Cancelar inscripción"
            message="Dejarás tu plaza libre y quitaremos los días del curso de tu agenda."
            confirmText="Cancelar inscripción"
            cancelText="Volver"
            onCancel={() => setCancelVisible(false)}
            onConfirm={handleConfirmCancel}
          />
          <CourseSurveyModal
            visible={surveyVisible}
            courseTitle={course.title}
            questions={surveyForm.questions}
            onClose={() => setSurveyVisible(false)}
            onSubmit={handleSubmitSurvey}
          />
          <Modal
            visible={checkinVisible}
            transparent
            animationType="fade"
            onRequestClose={() => setCheckinVisible(false)}
          >
            <KeyboardAvoidingView
              style={styles.modalOverlay}
              behavior={Platform.OS === "ios" ? "padding" : undefined}
            >
              <View style={styles.modalCard}>
                <Text style={styles.modalTitle}>Fichar asistencia</Text>
                <Text style={styles.modalText}>
                  Introduce el código de 6 dígitos que aparece en la pantalla de
                  la sala.
                </Text>
                <TextInput
                  value={codeInput}
                  onChangeText={(value) => {
                    setCodeInput(value.replace(/\D/g, "").slice(0, 6));
                    setCheckinError(null);
                  }}
                  keyboardType="number-pad"
                  maxLength={6}
                  autoFocus
                  placeholder="000000"
                  placeholderTextColor={MUTED_LIGHT}
                  style={styles.codeInput}
                  onSubmitEditing={handleSubmitCode}
                  textContentType="oneTimeCode"
                />
                {checkinError ? (
                  <Text style={styles.codeError}>{checkinError}</Text>
                ) : null}
                <View style={styles.modalActions}>
                  <TouchableOpacity
                    style={styles.modalCancel}
                    onPress={() => setCheckinVisible(false)}
                    activeOpacity={0.8}
                  >
                    <Text style={styles.modalCancelText}>Cerrar</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[
                      styles.modalConfirm,
                      (codeInput.length !== 6 || checkingIn) &&
                        styles.primaryButtonDisabled,
                    ]}
                    onPress={handleSubmitCode}
                    disabled={codeInput.length !== 6 || checkingIn}
                    activeOpacity={0.88}
                  >
                    {checkingIn ? (
                      <ActivityIndicator size="small" color="#FFFFFF" />
                    ) : (
                      <Text style={styles.primaryButtonText}>Fichar</Text>
                    )}
                  </TouchableOpacity>
                </View>
              </View>
            </KeyboardAvoidingView>
          </Modal>
        </>
      }
      rightSlot={
        canEditCourse ? (
          <View style={styles.headerActions}>
            {onEdit ? (
              <TouchableOpacity
                style={styles.headerIconButton}
                onPress={() => onEdit(course.id)}
                activeOpacity={0.7}
              >
                <Icon name="pencil-outline" size={18} color="#670CF5" />
              </TouchableOpacity>
            ) : null}
            {onDelete ? (
              <TouchableOpacity
                style={[styles.headerIconButton, styles.headerDangerButton]}
                onPress={handleDelete}
                activeOpacity={0.7}
              >
                <Icon name="trash-outline" size={18} color="#EF4444" />
              </TouchableOpacity>
            ) : null}
          </View>
        ) : null
      }
    >
        <ScrollView
        style={styles.scrollView}
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: Math.max(insets.bottom + 32, 40) },
        ]}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.heroCard}>
          <View style={styles.heroTopRow}>
            <View style={styles.heroBadge}>
              <Icon name="school-outline" size={16} color={PRIMARY} />
              <Text style={styles.heroBadgeText}>Curso</Text>
            </View>
            {course.is_liked ? (
              <View style={styles.savedBadge}>
                <Icon name="heart" size={14} color={SECONDARY} />
                <Text style={styles.savedBadgeText}>Guardado</Text>
              </View>
            ) : null}
          </View>

          <Text style={styles.heroTitle}>{course.title}</Text>

          {course.organization ? (
            <Text style={styles.heroSubtitle}>{course.organization}</Text>
          ) : null}

          <View style={styles.quickStats}>
            {quickStats.map((item) => (
              <InfoPill
                key={item.key}
                icon={item.icon}
                text={item.label}
                accent={item.accent}
              />
            ))}
          </View>

          <View style={styles.actionsRow}>
            <TouchableOpacity
              style={[
                styles.favoriteButton,
                course.is_liked && styles.favoriteButtonActive,
                favoriteLoading && styles.favoriteButtonDisabled,
              ]}
              onPress={handleToggleFavorite}
              activeOpacity={0.88}
              disabled={favoriteLoading}
            >
              <Icon
                name={course.is_liked ? "heart" : "heart-outline"}
                size={18}
                color={course.is_liked ? "#FFFFFF" : PRIMARY}
              />
              <Text
                style={[
                  styles.favoriteButtonText,
                  course.is_liked && styles.favoriteButtonTextActive,
                ]}
              >
                {course.is_liked ? "En mis cursos" : "Guardar"}
              </Text>
            </TouchableOpacity>

            {isInApp ? (
              !summary && summaryFailed ? (
                <TouchableOpacity
                  style={styles.primaryButton}
                  onPress={loadSummary}
                  activeOpacity={0.88}
                >
                  <Icon name="refresh" size={18} color="#FFFFFF" />
                  <Text style={styles.primaryButtonText}>
                    No se pudo cargar la inscripción. Reintentar
                  </Text>
                </TouchableOpacity>
              ) : !summary ? (
                <View style={[styles.primaryButton, styles.primaryButtonDisabled]}>
                  <ActivityIndicator size="small" color="#FFFFFF" />
                </View>
              ) : summary.is_enrolled ? (
                <View style={[styles.primaryButton, styles.primaryButtonEnrolled]}>
                  <Icon name="checkmark-circle" size={18} color="#FFFFFF" />
                  <Text style={styles.primaryButtonText}>Inscrito</Text>
                </View>
              ) : summary.is_full || summary.is_finished ? (
                <View style={[styles.primaryButton, styles.primaryButtonDisabled]}>
                  <Text style={styles.primaryButtonText}>
                    {summary.is_finished ? "Curso finalizado" : "Completo"}
                  </Text>
                </View>
              ) : course.self_enrollment_enabled === false ? (
                // El hospital inscribe a los asistentes desde el panel.
                <View
                  testID="course-invitation-only"
                  style={[styles.primaryButton, styles.primaryButtonDisabled]}
                >
                  <Icon name="lock-closed" size={16} color="#FFFFFF" />
                  <Text style={styles.primaryButtonText}>Inscripción por invitación</Text>
                </View>
              ) : (
                <TouchableOpacity
                  style={[
                    styles.primaryButton,
                    enrollmentBusy && styles.primaryButtonDisabled,
                  ]}
                  onPress={handleEnroll}
                  activeOpacity={0.88}
                  disabled={enrollmentBusy}
                >
                  {enrollmentBusy ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <>
                      <Text style={styles.primaryButtonText}>Inscribirme</Text>
                      <Icon name="arrow-forward" size={18} color="#FFFFFF" />
                    </>
                  )}
                </TouchableOpacity>
              )
            ) : course.registration_url ? (
              <TouchableOpacity
                style={styles.primaryButton}
                onPress={handleRegister}
                activeOpacity={0.88}
              >
                <Text style={styles.primaryButtonText}>Inscribirme</Text>
                <Icon name="arrow-forward" size={18} color="#FFFFFF" />
              </TouchableOpacity>
            ) : null}
          </View>

          {isInApp && summary ? (
            <View style={styles.enrollmentMeta}>
              {course.self_enrollment_enabled === false &&
              !summary.is_enrolled &&
              !summary.is_finished ? (
                <Text style={styles.enrollmentMetaText}>
                  Solo asisten los residentes que inscribe el hospital.
                </Text>
              ) : seatsLeft != null && !summary.is_enrolled && !summary.is_finished ? (
                <Text style={styles.enrollmentMetaText}>
                  {seatsLeft === 1 ? "Queda 1 plaza" : `Quedan ${seatsLeft} plazas`}
                </Text>
              ) : null}
              {summary.can_cancel ? (
                <TouchableOpacity
                  onPress={() => setCancelVisible(true)}
                  disabled={enrollmentBusy}
                  activeOpacity={0.7}
                >
                  <Text style={styles.cancelLink}>Cancelar inscripción</Text>
                </TouchableOpacity>
              ) : null}
            </View>
          ) : null}

          {enrollmentMessage ? (
            <View
              style={[
                styles.messageBox,
                enrollmentMessage.kind === "error"
                  ? styles.messageBoxError
                  : styles.messageBoxSuccess,
              ]}
            >
              <Text
                style={[
                  styles.messageText,
                  enrollmentMessage.kind === "error"
                    ? styles.messageTextError
                    : styles.messageTextSuccess,
                ]}
              >
                {enrollmentMessage.text}
              </Text>
            </View>
          ) : null}
        </View>

        <View style={styles.content}>
          {isInApp && summary?.is_enrolled && summary.is_session_today ? (
            <SectionCard title="Asistencia de hoy">
              {sessionsToday.length === 1 ? (
                <Text style={styles.todaySessionText} testID="course-today-session">
                  {[sessionsToday[0].label, sessionsToday[0].time, sessionsToday[0].location]
                    .filter(Boolean)
                    .join(" · ")}
                </Text>
              ) : null}
              {sessionsToday.length > 1 ? (
                <View style={styles.todaySessionList}>
                  {sessionsToday.map((session) => {
                    const attended = session.status === "attended";
                    const open = !attended && session.checkinOpen;
                    return (
                      <View
                        key={session.id ?? session.date}
                        style={styles.sessionRow}
                        testID={`course-today-session-${session.id ?? session.date}`}
                      >
                        <View style={styles.sessionInfo}>
                          <Text style={styles.timelineText}>{session.label}</Text>
                          {session.time || session.location ? (
                            <Text style={styles.sessionMeta}>
                              {[session.time, session.location].filter(Boolean).join(" · ")}
                            </Text>
                          ) : null}
                        </View>
                        <View
                          style={[
                            styles.sessionBadge,
                            attended && styles.sessionBadgeAttended,
                            open && styles.sessionBadgeOpen,
                          ]}
                        >
                          <Text
                            style={[
                              styles.sessionBadgeText,
                              attended && styles.sessionBadgeTextAttended,
                              open && styles.sessionBadgeTextOpen,
                            ]}
                          >
                            {attended
                              ? SESSION_STATUS_LABEL.attended
                              : open
                                ? "Fichaje abierto"
                                : SESSION_STATUS_LABEL.pending}
                          </Text>
                        </View>
                      </View>
                    );
                  })}
                </View>
              ) : null}
              {attendedToday ? (
                <View style={styles.attendedRow}>
                  <Icon name="checkmark-circle" size={22} color={SECONDARY} />
                  <Text style={styles.attendedText}>
                    {sessionsToday.length > 1
                      ? "Asistencia registrada en todas las sesiones de hoy"
                      : "Asistencia registrada"}
                  </Text>
                </View>
              ) : (
                <>
                  <Text style={styles.cardBody}>
                    {checkinOpenToday
                      ? "Escanea el QR de la sala o introduce el código que aparece en la pantalla."
                      : "Cuando la organización abra el fichaje, escanea el QR de la sala o introduce el código."}
                  </Text>
                  <TouchableOpacity
                    style={[styles.primaryButton, styles.checkinButton]}
                    onPress={openCheckinModal}
                    activeOpacity={0.88}
                  >
                    <Icon name="qr-code-outline" size={18} color="#FFFFFF" />
                    <Text style={styles.primaryButtonText}>Fichar</Text>
                  </TouchableOpacity>
                </>
              )}
            </SectionCard>
          ) : null}

          {isInApp && summary?.is_enrolled && sessionRows.length ? (
            <SectionCard title="Tus sesiones">
              {attendance ? (
                <View style={styles.attendanceSummary} testID="course-attendance-summary">
                  <View style={styles.attendanceRow}>
                    <View>
                      <Text style={styles.attendanceLabel}>Tu asistencia</Text>
                      <Text style={styles.attendanceValue}>{attendance.percent} %</Text>
                    </View>
                    {attendance.minPercent != null ? (
                      <View style={styles.attendanceMin}>
                        <Text style={styles.attendanceLabel}>Mínimo para el certificado</Text>
                        <Text style={styles.attendanceMinValue}>{attendance.minPercent} %</Text>
                      </View>
                    ) : null}
                  </View>
                  {attendance.minPercent != null ? (
                    <View style={styles.attendanceTrack}>
                      <View
                        style={[
                          styles.attendanceFill,
                          attendance.meets && styles.attendanceFillMet,
                          { width: `${Math.min(100, attendance.percent)}%` },
                        ]}
                      />
                      <View
                        style={[styles.attendanceMark, { left: `${attendance.minPercent}%` }]}
                      />
                    </View>
                  ) : null}
                  {attendance.message && survey?.kind !== "locked" ? (
                    <Text
                      style={[
                        styles.attendanceMessage,
                        attendance.tone === "success" && styles.attendanceMessageSuccess,
                        attendance.tone === "danger" && styles.attendanceMessageDanger,
                      ]}
                    >
                      {attendance.message}
                    </Text>
                  ) : null}
                </View>
              ) : null}
              {sessionRows.map((session) => (
                <View
                  key={session.id ?? session.date}
                  style={styles.sessionRow}
                  testID={`course-session-${session.id ?? session.date}`}
                >
                  <View style={styles.sessionInfo}>
                    <Text style={styles.timelineText}>{session.label}</Text>
                    <Text style={styles.sessionMeta}>
                      {[formatShortDate(session.date), session.time, session.location]
                        .filter(Boolean)
                        .join(" · ")}
                    </Text>
                  </View>
                  <View
                    style={[
                      styles.sessionBadge,
                      session.status === "attended" && styles.sessionBadgeAttended,
                      session.status === "missed" && styles.sessionBadgeMissed,
                    ]}
                  >
                    <Text
                      style={[
                        styles.sessionBadgeText,
                        session.status === "attended" && styles.sessionBadgeTextAttended,
                        session.status === "missed" && styles.sessionBadgeTextMissed,
                      ]}
                    >
                      {SESSION_STATUS_LABEL[session.status]}
                    </Text>
                  </View>
                </View>
              ))}
            </SectionCard>
          ) : null}

          {survey ? (
            <SectionCard title="Encuesta y certificado">
              <View testID={`course-survey-${survey.kind}`}>
                {survey.kind === "certificate" ? (
                  <>
                    <View style={styles.attendedRow}>
                      <Icon name="ribbon-outline" size={22} color={SECONDARY} />
                      <Text style={styles.attendedText}>Certificado de asistencia emitido</Text>
                    </View>
                    <Text style={styles.cardBody}>
                      {`Emitido el ${formatDateOnly(survey.certificate.issued_at)} · Código ${
                        survey.certificate.code
                      }`}
                    </Text>
                    <TouchableOpacity
                      style={[styles.primaryButton, styles.checkinButton]}
                      onPress={handleDownloadCertificate}
                      disabled={downloadingCertificate}
                      activeOpacity={0.88}
                      testID="course-certificate-download"
                    >
                      {downloadingCertificate ? (
                        <ActivityIndicator color="#FFFFFF" />
                      ) : (
                        <>
                          <Icon name="download-outline" size={18} color="#FFFFFF" />
                          <Text style={styles.primaryButtonText}>Descargar certificado</Text>
                        </>
                      )}
                    </TouchableOpacity>
                  </>
                ) : survey.kind === "available" ? (
                  <>
                    <Text style={styles.cardBody}>
                      Rellena la encuesta de satisfacción del curso para obtener tu
                      certificado de asistencia.
                    </Text>
                    <TouchableOpacity
                      style={[styles.primaryButton, styles.checkinButton]}
                      onPress={() => setSurveyVisible(true)}
                      activeOpacity={0.88}
                      testID="course-survey-open"
                    >
                      <Icon name="clipboard-outline" size={18} color="#FFFFFF" />
                      <Text style={styles.primaryButtonText}>Rellenar encuesta</Text>
                    </TouchableOpacity>
                  </>
                ) : (
                  <Text
                    style={[
                      styles.cardBody,
                      survey.kind === "locked" && styles.attendanceMessageDanger,
                    ]}
                  >
                    {survey.message}
                  </Text>
                )}
              </View>
            </SectionCard>
          ) : null}

          {(course.hospital?.name || course.venue_name || course.venue_address) && (
            <SectionCard title="Dónde se imparte">
              {course.hospital?.name ? (
                <InfoRow
                  icon="business-outline"
                  label="Hospital"
                  value={`${course.hospital.name}${
                    course.hospital.city ? ` · ${course.hospital.city}` : ""
                  }`}
                />
              ) : null}
              {course.venue_name ? (
                <InfoRow icon="location-outline" label="Sede" value={course.venue_name} />
              ) : null}
              {course.venue_address ? (
                <InfoRow
                  icon="navigate-outline"
                  label="Dirección"
                  value={course.venue_address}
                />
              ) : null}
            </SectionCard>
          )}

          {sortedDates.length > 1 ? (
            <SectionCard title="Calendario">
              {sortedDates.map((date) => (
                <View key={date} style={styles.timelineRow}>
                  <View style={styles.timelineDot} />
                  <Text style={styles.timelineText}>{formatShortDate(date)}</Text>
                </View>
              ))}
            </SectionCard>
          ) : null}

          {specialitiesText || course.course_code || course.course_directors ? (
            <SectionCard title="Ficha del curso">
              {specialitiesText ? (
                <View style={styles.dataRow}>
                  <Text style={styles.dataLabel}>
                    {course.all_specialities || (course.speciality_ids?.length ?? 0) <= 1
                      ? "Especialidad"
                      : "Especialidades"}
                  </Text>
                  <Text style={styles.dataValue}>{specialitiesText}</Text>
                </View>
              ) : null}
              {course.course_code ? (
                <View style={styles.dataRow}>
                  <Text style={styles.dataLabel}>Código</Text>
                  <Text style={styles.dataValue}>{course.course_code}</Text>
                </View>
              ) : null}
              {course.course_directors ? (
                <View style={styles.dataRow}>
                  <Text style={styles.dataLabel}>Dirección</Text>
                  <Text style={styles.dataValue}>{course.course_directors}</Text>
                </View>
              ) : null}
            </SectionCard>
          ) : null}

          {documents.length > 0 ? (
            <SectionCard title="Documentos">
              {documents.map((document, index) => (
                <TouchableOpacity
                  key={document.id}
                  testID={`course-document-${document.kind}`}
                  style={[
                    styles.documentRow,
                    index < documents.length - 1 && styles.documentRowDivider,
                  ]}
                  onPress={() => handleOpenDocument(document)}
                  disabled={openingDocumentId !== null}
                  activeOpacity={0.85}
                  accessibilityRole="button"
                  accessibilityLabel={`Abrir ${document.label}`}
                >
                  <View style={styles.infoIconWrap}>
                    <Icon name="document-text-outline" size={15} color={PRIMARY} />
                  </View>
                  <View style={styles.infoCopy}>
                    <Text style={styles.infoLabel}>{document.label}</Text>
                    <Text style={styles.documentName} numberOfLines={1}>
                      {document.file_name}
                    </Text>
                  </View>
                  {openingDocumentId === document.id ? (
                    <ActivityIndicator size="small" color={PRIMARY} />
                  ) : (
                    <Icon name="chevron-forward" size={18} color={MUTED_LIGHT} />
                  )}
                </TouchableOpacity>
              ))}
            </SectionCard>
          ) : null}

          {!isInApp && course.registration_url ? (
            <SectionCard title="Inscripción">
              <Text style={styles.cardBody}>
                Accede al enlace oficial para revisar plazas, requisitos y el
                formulario de inscripción.
              </Text>
              <TouchableOpacity
                style={styles.secondaryAction}
                onPress={handleRegister}
                activeOpacity={0.85}
              >
                <Text style={styles.secondaryActionText}>Abrir enlace</Text>
                <Icon name="open-outline" size={16} color={PRIMARY} />
              </TouchableOpacity>
            </SectionCard>
          ) : null}

          {course.objectives ? (
            <SectionCard title="Objetivos">
              <Text style={styles.cardBody}>{course.objectives}</Text>
            </SectionCard>
          ) : null}

          {course.more_info ? (
            <SectionCard title="Más información">
              <LinkifiedText
                style={styles.cardBody}
                onLinkPress={() =>
                  posthogLogger.capture("course_more_info_link_opened", {
                    course_id: courseId,
                  })
                }
              >
                {course.more_info}
              </LinkifiedText>
            </SectionCard>
          ) : null}
        </View>
        </ScrollView>
    </HeroScreenLayout>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: BG_LIGHT,
  },
  headerActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  headerIconButton: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: "rgba(103,12,245,0.10)",
    alignItems: "center",
    justifyContent: "center",
  },
  headerDangerButton: {
    backgroundColor: "rgba(239,68,68,0.12)",
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingTop: 16,
  },
  stateContainer: {
    flex: 1,
    backgroundColor: BG_LIGHT,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 24,
  },
  stateIconWrap: {
    width: 72,
    height: 72,
    borderRadius: 24,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#FEF2F2",
    marginBottom: 16,
  },
  stateTitle: {
    fontSize: 20,
    fontWeight: "700",
    color: ACCENT,
    textAlign: "center",
  },
  stateText: {
    marginTop: 10,
    fontSize: 15,
    color: MUTED,
    textAlign: "center",
    lineHeight: 22,
  },
  secondaryButton: {
    marginTop: 18,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: `${PRIMARY}24`,
    backgroundColor: "#FFFFFF",
  },
  secondaryButtonText: {
    color: PRIMARY,
    fontSize: 14,
    fontWeight: "700",
  },
  heroCard: {
    backgroundColor: "#FFFFFF",
    borderRadius: 24,
    padding: 20,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.08,
    shadowRadius: 16,
    elevation: 3,
    borderWidth: 1,
    borderColor: CARD_BORDER,
    marginTop: 16,
  },
  heroTopRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  heroBadge: {
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: `${PRIMARY}12`,
  },
  heroBadgeText: {
    color: PRIMARY,
    fontSize: 12,
    fontWeight: "700",
  },
  savedBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: `${SECONDARY}14`,
  },
  savedBadgeText: {
    color: SECONDARY,
    fontSize: 12,
    fontWeight: "700",
  },
  heroTitle: {
    marginTop: 14,
    fontSize: 24,
    fontWeight: "700",
    color: ACCENT,
    lineHeight: 31,
  },
  heroSubtitle: {
    marginTop: 8,
    fontSize: 15,
    color: MUTED,
    lineHeight: 22,
  },
  quickStats: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginTop: 18,
    alignItems: "flex-start",
  },
  infoPill: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
    borderRadius: 18,
    paddingHorizontal: 12,
    paddingVertical: 9,
    maxWidth: "100%",
    flexShrink: 1,
  },
  infoPillPurple: {
    backgroundColor: `${PRIMARY}10`,
  },
  infoPillGreen: {
    backgroundColor: `${SECONDARY}12`,
  },
  infoPillBlue: {
    backgroundColor: "#DBEAFE",
  },
  infoPillText: {
    fontSize: 13,
    fontWeight: "700",
    flexShrink: 1,
    lineHeight: 18,
  },
  infoPillTextPurple: {
    color: PRIMARY,
  },
  infoPillTextGreen: {
    color: SECONDARY,
  },
  infoPillTextBlue: {
    color: "#2563EB",
  },
  actionsRow: {
    marginTop: 18,
    gap: 12,
  },
  favoriteButton: {
    minHeight: 48,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: `${PRIMARY}24`,
    backgroundColor: `${PRIMARY}08`,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  favoriteButtonActive: {
    backgroundColor: PRIMARY,
    borderColor: PRIMARY,
  },
  favoriteButtonDisabled: {
    opacity: 0.7,
  },
  favoriteButtonText: {
    color: PRIMARY,
    fontSize: 14,
    fontWeight: "700",
  },
  favoriteButtonTextActive: {
    color: "#FFFFFF",
  },
  primaryButton: {
    backgroundColor: PRIMARY,
    borderRadius: 18,
    paddingVertical: 15,
    alignItems: "center",
    justifyContent: "center",
    flexDirection: "row",
    gap: 8,
  },
  primaryButtonText: {
    color: "#FFFFFF",
    fontSize: 15,
    fontWeight: "700",
  },
  primaryButtonDisabled: {
    opacity: 0.55,
  },
  primaryButtonEnrolled: {
    backgroundColor: SECONDARY,
  },
  enrollmentMeta: {
    marginTop: 12,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    flexWrap: "wrap",
    gap: 8,
  },
  enrollmentMetaText: {
    fontSize: 13,
    fontWeight: "600",
    color: MUTED,
  },
  cancelLink: {
    fontSize: 13,
    fontWeight: "700",
    color: DANGER,
  },
  messageBox: {
    marginTop: 12,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  messageBoxSuccess: {
    backgroundColor: `${SECONDARY}14`,
  },
  messageBoxError: {
    backgroundColor: "#FEF2F2",
  },
  messageText: {
    fontSize: 14,
    lineHeight: 20,
    fontWeight: "600",
  },
  messageTextSuccess: {
    color: SECONDARY,
  },
  messageTextError: {
    color: DANGER,
  },
  checkinButton: {
    marginTop: 14,
  },
  attendedRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  attendedText: {
    fontSize: 15,
    fontWeight: "700",
    color: SECONDARY,
  },
  attendanceSummary: {
    paddingBottom: 14,
    marginBottom: 6,
    borderBottomWidth: 1,
    borderBottomColor: CARD_BORDER,
    gap: 10,
  },
  attendanceRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-end",
    gap: 12,
  },
  attendanceLabel: {
    fontSize: 12,
    fontWeight: "600",
    color: MUTED,
  },
  attendanceValue: {
    fontSize: 26,
    fontWeight: "800",
    color: ACCENT,
  },
  attendanceMin: {
    alignItems: "flex-end",
  },
  attendanceMinValue: {
    fontSize: 18,
    fontWeight: "700",
    color: ACCENT,
  },
  attendanceTrack: {
    height: 8,
    borderRadius: 999,
    backgroundColor: BG_LIGHT,
    overflow: "hidden",
  },
  attendanceFill: {
    height: "100%",
    borderRadius: 999,
    backgroundColor: PRIMARY,
  },
  attendanceFillMet: {
    backgroundColor: SECONDARY,
  },
  attendanceMark: {
    position: "absolute",
    top: 0,
    bottom: 0,
    width: 2,
    marginLeft: -1,
    backgroundColor: ACCENT,
  },
  attendanceMessage: {
    fontSize: 13,
    lineHeight: 18,
    color: MUTED,
  },
  attendanceMessageSuccess: {
    color: SECONDARY,
    fontWeight: "600",
  },
  attendanceMessageDanger: {
    color: DANGER,
    fontWeight: "600",
  },
  sessionRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 8,
    gap: 12,
  },
  sessionInfo: {
    flex: 1,
    gap: 2,
  },
  sessionMeta: {
    fontSize: 13,
    color: MUTED,
  },
  todaySessionText: {
    fontSize: 15,
    color: ACCENT,
    fontWeight: "600",
    marginBottom: 8,
  },
  sessionBadge: {
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
    backgroundColor: BG_LIGHT,
  },
  sessionBadgeAttended: {
    backgroundColor: `${SECONDARY}14`,
  },
  sessionBadgeMissed: {
    backgroundColor: "#FEF2F2",
  },
  sessionBadgeText: {
    fontSize: 12,
    fontWeight: "700",
    color: MUTED,
  },
  sessionBadgeTextAttended: {
    color: SECONDARY,
  },
  sessionBadgeTextMissed: {
    color: DANGER,
  },
  sessionBadgeOpen: {
    backgroundColor: `${PRIMARY}14`,
  },
  sessionBadgeTextOpen: {
    color: PRIMARY,
  },
  todaySessionList: {
    marginBottom: 8,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: "rgba(0, 0, 0, 0.5)",
    justifyContent: "center",
    padding: 24,
  },
  modalCard: {
    backgroundColor: "#FFFFFF",
    borderRadius: 24,
    padding: 22,
  },
  modalTitle: {
    fontSize: 20,
    fontWeight: "700",
    color: ACCENT,
  },
  modalText: {
    marginTop: 8,
    fontSize: 15,
    lineHeight: 22,
    color: MUTED,
  },
  codeInput: {
    marginTop: 18,
    borderWidth: 1,
    borderColor: `${PRIMARY}30`,
    borderRadius: 16,
    paddingVertical: 14,
    fontSize: 30,
    fontWeight: "700",
    letterSpacing: 10,
    textAlign: "center",
    color: ACCENT,
  },
  codeError: {
    marginTop: 10,
    fontSize: 14,
    fontWeight: "600",
    color: DANGER,
    textAlign: "center",
  },
  modalActions: {
    marginTop: 20,
    flexDirection: "row",
    gap: 10,
  },
  modalCancel: {
    flex: 1,
    borderRadius: 16,
    paddingVertical: 14,
    alignItems: "center",
    backgroundColor: BG_LIGHT,
  },
  modalCancelText: {
    color: MUTED,
    fontSize: 15,
    fontWeight: "700",
  },
  modalConfirm: {
    flex: 1,
    borderRadius: 16,
    paddingVertical: 14,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: PRIMARY,
  },
  content: {
    paddingTop: 18,
    gap: 18,
  },
  section: {
    gap: 10,
  },
  sectionLabel: {
    fontSize: 13,
    fontWeight: "700",
    color: MUTED,
    textTransform: "uppercase",
    letterSpacing: 0.6,
  },
  sectionCard: {
    backgroundColor: "#FFFFFF",
    borderRadius: 20,
    borderWidth: 1,
    borderColor: CARD_BORDER,
    padding: 16,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.04,
    shadowRadius: 8,
    elevation: 1,
  },
  infoRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 12,
    paddingVertical: 10,
  },
  infoIconWrap: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: `${PRIMARY}10`,
    alignItems: "center",
    justifyContent: "center",
  },
  infoCopy: {
    flex: 1,
    gap: 3,
  },
  infoLabel: {
    fontSize: 12,
    fontWeight: "700",
    color: MUTED_LIGHT,
    textTransform: "uppercase",
    letterSpacing: 0.5,
  },
  infoValue: {
    fontSize: 15,
    lineHeight: 22,
    color: ACCENT,
    fontWeight: "600",
  },
  documentRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 10,
  },
  documentRowDivider: {
    borderBottomWidth: 1,
    borderBottomColor: CARD_BORDER,
  },
  documentName: {
    fontSize: 15,
    color: ACCENT,
    fontWeight: "600",
  },
  timelineRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 7,
  },
  timelineDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: PRIMARY,
  },
  timelineText: {
    fontSize: 15,
    color: ACCENT,
    fontWeight: "600",
  },
  cardBody: {
    fontSize: 15,
    color: MUTED,
    lineHeight: 23,
  },
  dataRow: {
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: CARD_BORDER,
  },
  dataLabel: {
    fontSize: 12,
    fontWeight: "700",
    color: MUTED_LIGHT,
    textTransform: "uppercase",
    letterSpacing: 0.5,
    marginBottom: 4,
  },
  dataValue: {
    fontSize: 15,
    fontWeight: "600",
    color: ACCENT,
    lineHeight: 22,
  },
  secondaryAction: {
    marginTop: 14,
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 999,
    backgroundColor: `${PRIMARY}10`,
    borderWidth: 1,
    borderColor: `${PRIMARY}18`,
  },
  secondaryActionText: {
    color: PRIMARY,
    fontSize: 14,
    fontWeight: "700",
  },
});
