// Plain browser JS: the sidebar toggle and the character counter.
document.getElementById("menu").addEventListener("click", function () {
  document.getElementById("sidebar").classList.toggle("open");
});
document.querySelectorAll("[data-counter]").forEach(function (field) {
  field.addEventListener("input", function () {
    document.getElementById(field.dataset.counter).textContent = field.value.length + "/" + field.maxLength;
  });
});
