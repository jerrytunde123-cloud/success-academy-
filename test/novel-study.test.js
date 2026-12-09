const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const study = require('../assets/wounds-to-wings-study.json');

test('Wounds to Wings study pack contains complete chapter and quiz data', function () {
    assert.equal(study.chapters.length, 11);
    assert.equal(study.themes.length, 10);
    assert.equal(study.questions.length, 500);
    assert.equal(study.questionSections.length, 12);
    assert.ok(fs.statSync(require.resolve('../assets/wounds-to-wings-500-practice-questions.pdf')).size > 0);

    study.questions.forEach(function (question, index) {
        assert.equal(question.number, index + 1);
        assert.equal(question.options.length, 4);
        assert.ok(question.options.some(function (option) { return option.letter === question.answer; }));
        assert.ok(study.questionSections.some(function (section) { return section.id === question.sectionId; }));
    });
});
