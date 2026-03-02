import fs from "fs";
import * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.mjs";
import { createClient } from "@supabase/supabase-js";
import OpenAI from "openai";
import "dotenv/config";

/* ===============================
   SUPABASE
================================ */
const supabase = createClient(
    process.env.SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY
);

/* ===============================
   OPENAI
================================ */
const openai = new OpenAI({
    apiKey: process.env.OPENAI_API_KEY,
});

/* ===============================
   EXTRAIR TEXTO DO PDF
================================ */
async function extractTextFromPDF(path) {
    const data = new Uint8Array(fs.readFileSync(path));

    const pdf = await pdfjsLib.getDocument({ data }).promise;

    let fullText = "";

    for (let i = 1; i <= pdf.numPages; i++) {
        console.log(`Lendo página ${i}/${pdf.numPages}`);

        const page = await pdf.getPage(i);
        const content = await page.getTextContent();

        const strings = content.items.map((item) => item.str);
        fullText += strings.join(" ") + "\n\n";
    }

    return fullText;
}

/* ===============================
   IMPORTAR CURSO
================================ */
async function run() {
    try {
        console.log("📄 Lendo PDF...");

        const text = await extractTextFromPDF("./curso.pdf");

        console.log("🧠 Estruturando curso com IA...");

        const completion = await openai.chat.completions.create({
            model: "gpt-4.1",
            messages: [
                {
                    role: "user",
                    content: `
Transforme o texto abaixo em um curso estruturado no formato JSON:

{
  "course_title": "",
  "modules":[
    {
      "title":"",
      "lessons":[
        {
          "title":"",
          "content":"",
          "exercises":[]
        }
      ]
    }
  ]
}

REGRAS IMPORTANTES:
- Organize pedagogicamente
- Detecte exercícios automaticamente
- Não invente conteúdo
- Responda SOMENTE JSON válido

TEXTO:
${text}
`,
                },
            ],
        });

        let responseText = completion.choices[0].message.content;

        // remove ```json e ```
        responseText = responseText
            .replace(/```json/g, "")
            .replace(/```/g, "")
            .trim();

        const courseJson = JSON.parse(responseText);

        console.log("📚 Criando curso no Supabase...");

        /* ===============================
           COURSE
        ============================== */

        const { data: course, error: courseError } = await supabase
            .from("courses")
            .insert({ title: courseJson.course_title })
            .select()
            .single();

        if (courseError) throw courseError;

        /* ===============================
           MODULES + LESSONS
        ============================== */
        for (const [mIndex, module] of courseJson.modules.entries()) {
            console.log(`📦 Módulo: ${module.title}`);

            const { data: moduleRow, error: moduleError } = await supabase
                .from("course_modules")
                .insert({
                    course_id: course.id,
                    title: module.title,
                    position: mIndex,
                })
                .select()
                .single();

            if (moduleError) throw moduleError;

            for (const [lIndex, lesson] of module.lessons.entries()) {
                console.log(`   📖 Aula: ${lesson.title}`);

                const { data: lessonRow, error: lessonError } = await supabase
                    .from("lessons")
                    .insert({
                        module_id: moduleRow.id,
                        title: lesson.title,
                        content: lesson.content,
                        position: lIndex,
                    })
                    .select()
                    .single();

                if (lessonError) throw lessonError;

                /* ===============================
                   EXERCISES
                ============================== */
                for (const ex of lesson.exercises || []) {
                    await supabase.from("exercises").insert({
                        lesson_id: lessonRow.id,
                        instruction: ex,
                        type: "practice",
                    });
                }

                /* ===============================
                   EMBEDDINGS (RAG)
                ============================== */
                console.log("      🧩 Gerando embedding...");

                const embedding = await openai.embeddings.create({
                    model: "text-embedding-3-small",
                    input: lesson.content,
                });

                await supabase.from("lesson_chunks").insert({
                    lesson_id: lessonRow.id,
                    content: lesson.content,
                    embedding: embedding.data[0].embedding,
                });
            }
        }

        console.log("✅ Curso importado com sucesso!");
    } catch (err) {
        console.error("❌ ERRO:", err);
    }
}

run();